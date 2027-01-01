import { useState, type ReactNode } from "react";
import "./accountPanel.css";
import { Button, Field, Input, Select, Textarea } from "../../components/primitives";
import { money } from "../../domain/currency/format";
import { inProgressCount, openCount } from "../../domain/support/ticket";

/**
 * The customer account, as the supplied design lays it out.
 *
 * THE STAFF-FACING TWIN of the customer's own portal. Same account, but
 * everything the customer is not shown: what they owe, what we think of
 * their tickets, what is in the pipeline, and the record's own fields
 * down the right where they can be corrected.
 *
 * ── WHY IT TAKES A VIEW MODEL ───────────────────────────────────────
 *
 * Every figure on this panel already has a definition somewhere that is
 * tested — accountSummary for the money, the ticket rules for the
 * counts. This component does no arithmetic it could get wrong: it is
 * handed what to draw, and draws it.
 *
 * That matters most for "Total Business". A tile with a number in it
 * gets repeated in meetings, and a number this component invented would
 * be a number nothing agrees with.
 *
 * ── NOTHING IS INVENTED ─────────────────────────────────────────────
 *
 * A figure with nothing behind it shows an em dash, not a zero. Zero
 * quoted and "we have never quoted them" are different facts, and a
 * panel that renders both as 0 is lying about one of them.
 */

export interface AccountTenant {
  name: string;
  tenantId: string;
  primaryDomain: string;
  verifiedDomains: string[];
  verified: boolean;
}

export interface AccountSubscriptionRow {
  id: string;
  product: string;
  logo: string | null;
  plan: string;
  licences: number | null;
  status: string;
  renewsOn: string;
}

export interface AccountActivityRow {
  id: string;
  kind: "subscription" | "account" | "ticket" | "quotation" | "payment" | "other";
  text: string;
  at: string;
}

/** One tile's worth. `value` is already formatted; `sub` is the line under it. */
export interface AccountTile {
  value: string;
  sub: string;
}

export interface AccountView {
  company: string;
  code: string;
  status: string;
  since: string;
  type: string;
  /** Vendors they buy, as a line: "Microsoft, Adobe, Autodesk". */
  vendors: string;

  contactName: string;
  contactRole: string;
  contactPhone: string;
  contactEmail: string;

  quotes: AccountTile;
  invoices: AccountTile;
  subscriptionsTile: AccountTile;
  renewalsTile: AccountTile;
  ticketsTile: AccountTile;
  businessTile: AccountTile;

  subscriptions: AccountSubscriptionRow[];
  tenant: AccountTenant | null;
  activity: AccountActivityRow[];

  counts: {
    subscriptions: number;
    tenants: number;
    licences: number;
    invoices: number;
    documents: number;
    contacts: number;
  };
}

/** The record's own fields, as the right-hand column edits them. */
export interface AccountFields {
  code: string;
  company: string;
  contactName: string;
  email: string;
  phone: string;
  whatsapp: string;
  whatsappOptIn: boolean;
  gstin: string;
  pan: string;
  type: string;
  industry: string;
  registeredAddress: string;
  billingAddress: string;
}

export type AccountTab =
  | "overview" | "subscriptions" | "tenants" | "licences"
  | "invoices" | "payments" | "documents" | "history";

const DASH = "—";

const shortDate = (iso: string): string => {
  if (!iso) return DASH;
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

function Ico({ name, size = 17 }: { name: string; size?: number }) {
  const p: Record<string, ReactNode> = {
    building: <><path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16" /><path d="M15 9h3a2 2 0 0 1 2 2v10" /><path d="M8 7h3M8 11h3M8 15h3" /></>,
    user: <><circle cx="12" cy="8" r="3.4" /><path d="M4.5 21a7.5 7.5 0 0 1 15 0" /></>,
    phone: <><path d="M5 3h4l2 5-2.5 1.5a12 12 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2.2 2A17.8 17.8 0 0 1 3 5.2 2 2 0 0 1 5 3Z" /></>,
    mail: <><rect x="2.5" y="4.5" width="19" height="15" rx="2" /><path d="m3 6 9 6 9-6" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    upload: <><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M4 20h16" /></>,
    rupee: <><path d="M7 4h10M7 9h10M7 4c5 0 7 1.6 7 4.5S12 13 7 13l8 7" /></>,
    layers: <><path d="m12 3 9 5-9 5-9-5Z" /><path d="m3 13 9 5 9-5" /></>,
    headset: <><path d="M4 14v-2a8 8 0 1 1 16 0v2" /><path d="M4 14a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2Zm16 0a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2Z" /></>,
    caret: <><path d="m6 9 6 6 6-6" /></>,
    doc: <><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z" /><path d="M14 2v5h5" /></>,
    refresh: <><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /><path d="M3 21v-5h5" /></>,
    cloud: <><path d="M17.5 19a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.34 9.5 4 4 0 0 0 7 17.5" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>,
    copy: <><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
    check: <><path d="m4 12.5 5 5L20 6.5" /></>,
    x: <><path d="M6 6l12 12M18 6 6 18" /></>,
    arrow: <><path d="M5 12h13M13 6l6 6-6 6" /></>,
    external: <><path d="M14 4h6v6" /><path d="M20 4 10 14" /><path d="M18 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" /></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">{p[name] ?? null}</svg>
  );
}

const TABS: { id: AccountTab; label: string; count?: keyof AccountView["counts"] }[] = [
  { id: "overview", label: "Overview" },
  { id: "subscriptions", label: "Subscriptions", count: "subscriptions" },
  { id: "tenants", label: "Microsoft Tenants", count: "tenants" },
  { id: "licences", label: "Licenses & Users", count: "licences" },
  { id: "invoices", label: "Invoices", count: "invoices" },
  { id: "payments", label: "Payments" },
  { id: "documents", label: "Documents", count: "documents" },
  { id: "history", label: "History" },
];

function Pill({ tone, children }: { tone: "good" | "warn" | "info" | "flat"; children: ReactNode }) {
  const bg = { good: "#e8f7ed", warn: "#fdf0dd", info: "#e8effc", flat: "#f1f3f8" }[tone];
  const fg = { good: "#1d7a3d", warn: "#935c0a", info: "#27508f", flat: "#6b7383" }[tone];
  return (
    <span style={{
      background: bg, color: fg, fontSize: 11.5, fontWeight: 600,
      padding: "3px 9px", borderRadius: 999, whiteSpace: "nowrap",
      display: "inline-flex", alignItems: "center", gap: 4,
    }}>{children}</span>
  );
}

function statusPill(status: string) {
  const s = status.toLowerCase();
  if (s === "active" || s === "verified") return "good" as const;
  if (s.includes("expir") || s.includes("soon") || s.includes("due")) return "warn" as const;
  return "flat" as const;
}

export function CustomerAccountPanel({
  view, fields, tab = "overview", onTab, onField, onAction, onClose, onSave, saving,
}: {
  view: AccountView;
  fields: AccountFields;
  tab?: AccountTab;
  onTab?: (t: AccountTab) => void;
  onField?: <K extends keyof AccountFields>(key: K, value: AccountFields[K]) => void;
  onAction?: (action: string) => void;
  onClose?: () => void;
  onSave?: () => void;
  saving?: boolean;
}) {
  const [sideTab, setSideTab] = useState<"details" | "contacts" | "more">("details");
  const [addressKind, setAddressKind] = useState<"registered" | "billing">("registered");
  const [copied, setCopied] = useState(false);

  const act = (a: string) => onAction?.(a);
  const set = <K extends keyof AccountFields>(k: K) =>
    (v: AccountFields[K]) => onField?.(k, v);

  const copyTenant = async () => {
    if (!view.tenant?.tenantId) return;
    try {
      await navigator.clipboard.writeText(view.tenant.tenantId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* insecure context or refused; the id is on screen anyway */ }
  };

  return (
    <div className="ca-panel">
      {/* ── HEADER ──────────────────────────────────────────────── */}
      <div className="ca-head">
        <div className="ca-head-main">
          <h2>Customer Account</h2>
          <p>View and manage complete customer information, subscriptions, tenants,
            licenses, invoices and documents.</p>
        </div>
        <button type="button" className="ca-close" onClick={onClose} aria-label="Close">
          <Ico name="x" size={21} />
        </button>
      </div>

      {/* ── IDENTITY ────────────────────────────────────────────── */}
      <div className="ca-id">
        <span className="ca-id-mark"><Ico name="building" size={28} /></span>

        <div className="ca-id-main">
          <span className="ca-id-name">{view.company || "Unnamed customer"}</span>
          <div className="ca-id-row">
            <Pill tone={statusPill(view.status)}>● {view.status || "Customer"}</Pill>
            {view.code ? <Pill tone="flat">{view.code}</Pill> : null}
            {view.since ? <span className="ca-id-meta">Since {shortDate(view.since)}</span> : null}
          </div>
          <span className="ca-id-meta">
            {view.type || DASH}
            {view.vendors ? <>{"  |  "}{view.vendors}</> : null}
          </span>
        </div>

        <div className="ca-id-contact">
          <span className="ca-id-contact-line">
            <Ico name="user" />
            <span className="ca-id-contact-name">{view.contactName || DASH}</span>
          </span>
          {view.contactRole
            ? <span className="ca-id-contact-line" style={{ paddingLeft: 26 }}>
                <span className="ca-id-meta">{view.contactRole}</span>
              </span>
            : null}
          <span className="ca-id-contact-line">
            <Ico name="phone" /><span>{view.contactPhone || DASH}</span>
          </span>
          <span className="ca-id-contact-line">
            <Ico name="mail" /><span>{view.contactEmail || DASH}</span>
          </span>
        </div>
      </div>

      {/* ── ACTIONS ─────────────────────────────────────────────── */}
      <div className="ca-actions">
        <button type="button" className="ca-act primary" onClick={() => act("new-quotation")}>
          <Ico name="plus" /> New Quotation <Ico name="caret" size={15} />
        </button>
        <button type="button" className="ca-act" onClick={() => act("upload-invoice")}>
          <Ico name="upload" /> Upload Invoice
        </button>
        <button type="button" className="ca-act" onClick={() => act("record-payment")}>
          <Ico name="rupee" /> Record Payment
        </button>
        <button type="button" className="ca-act" onClick={() => act("add-subscription")}>
          <Ico name="layers" /> Add Subscription
        </button>
        <button type="button" className="ca-act" onClick={() => act("create-ticket")}>
          <Ico name="headset" /> Create Ticket
        </button>
        <button type="button" className="ca-act" onClick={() => act("more")}>
          More <Ico name="caret" size={15} />
        </button>
      </div>

      {/* ── THE SIX FIGURES ─────────────────────────────────────── */}
      <div className="ca-tiles">
        <Tile ico="doc" tint="#eaf0fd" fg="#2d5bb9" label="Quotes" t={view.quotes} />
        <Tile ico="doc" tint="#e7f6ec" fg="#1d7a44" label="Invoices" t={view.invoices} />
        <Tile ico="layers" tint="#f1eafd" fg="#6a42c4" label="Subscriptions" t={view.subscriptionsTile} />
        <Tile ico="refresh" tint="#fdf1e0" fg="#b4700f" label="Renewals Due" t={view.renewalsTile} />
        <Tile ico="headset" tint="#fdeaf1" fg="#b5306a" label="Open Tickets" t={view.ticketsTile} />
        <Tile ico="layers" tint="#e6f6f6" fg="#14827d" label="Total Business" t={view.businessTile} />
      </div>

      {/* ── TABS ────────────────────────────────────────────────── */}
      <div className="ca-tabs" role="tablist">
        {TABS.map((t) => {
          const n = t.count ? view.counts[t.count] : undefined;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`ca-tab${tab === t.id ? " on" : ""}`}
              onClick={() => onTab?.(t.id)}
            >
              {t.label}
              {typeof n === "number" ? <span className="ca-tab-count">{n}</span> : null}
            </button>
          );
        })}
      </div>

      {/* ── BODY ────────────────────────────────────────────────── */}
      <div className="ca-body">
        <div className="ca-col">
          <section className="ca-card">
            <div className="ca-card-head">
              <span className="ca-card-title"><Ico name="layers" /> Active Subscriptions</span>
              <button type="button" className="ca-card-link" onClick={() => onTab?.("subscriptions")}>
                View All <Ico name="arrow" size={14} />
              </button>
            </div>
            <div className="ca-card-body flush">
              {view.subscriptions.length === 0 ? (
                <Blank>Nothing is running on this account.</Blank>
              ) : (
                <table className="ca-table">
                  <thead>
                    <tr>
                      <th>Product / Subscription</th><th>Plan / SKU</th>
                      <th>Licenses</th><th>Status</th><th>Renewal Date</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {view.subscriptions.slice(0, 5).map((s) => (
                      <tr key={s.id}>
                        <td>
                          <span className="ca-prod">
                            {s.logo ? <img src={s.logo} alt="" /> : null}{s.product}
                          </span>
                        </td>
                        <td>{s.plan || DASH}</td>
                        <td>{typeof s.licences === "number" ? s.licences : DASH}</td>
                        <td><Pill tone={statusPill(s.status)}>{s.status}</Pill></td>
                        <td>{s.renewsOn ? shortDate(s.renewsOn) : DASH}</td>
                        <td>
                          <button
                            type="button" className="ca-rowmenu"
                            aria-label={`Actions for ${s.product}`}
                            onClick={() => act(`subscription:${s.id}`)}
                          >···</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 16 }}>
            <section className="ca-card">
              <div className="ca-card-head">
                <span className="ca-card-title"><Ico name="cloud" /> Microsoft Tenant(s)</span>
                <button type="button" className="ca-card-link" onClick={() => onTab?.("tenants")}>
                  View All <Ico name="arrow" size={14} />
                </button>
              </div>
              <div className="ca-card-body">
                {!view.tenant ? (
                  <Blank>No tenant linked.</Blank>
                ) : (
                  <>
                    <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 10 }}>
                      <strong style={{ fontSize: 13.5 }}>{view.tenant.name}</strong>
                      {view.tenant.verified
                        ? <Pill tone="good">✓ Verified</Pill>
                        : <Pill tone="warn">Not verified</Pill>}
                    </div>
                    <div className="ca-kv">
                      <div className="ca-kv-line">
                        <span className="ca-kv-k">Tenant ID:</span>
                        <span className="ca-kv-v mono">{view.tenant.tenantId || DASH}</span>
                        {view.tenant.tenantId ? (
                          <button type="button" className="ca-rowmenu" onClick={copyTenant}
                            aria-label="Copy tenant ID">
                            <Ico name={copied ? "check" : "copy"} size={14} />
                          </button>
                        ) : <span />}
                      </div>
                      <div className="ca-kv-line">
                        <span className="ca-kv-k">Primary Domain:</span>
                        <span className="ca-kv-v">{view.tenant.primaryDomain || DASH}</span><span />
                      </div>
                      <div className="ca-kv-line">
                        <span className="ca-kv-k">Verified Domains:</span>
                        <span className="ca-kv-v">{view.tenant.verifiedDomains.join(", ") || DASH}</span><span />
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 9, marginTop: 14, flexWrap: "wrap" }}>
                      <button type="button" className="ca-act" onClick={() => act("open-admin-centre")}>
                        Open Admin Centre <Ico name="external" size={14} />
                      </button>
                      <button type="button" className="ca-act" onClick={() => act("manage-tenant")}
                        style={{ borderColor: "#e3b572", color: "#b4700f" }}>
                        Manage Tenant
                      </button>
                    </div>
                  </>
                )}
              </div>
            </section>

            <section className="ca-card">
              <div className="ca-card-head">
                <span className="ca-card-title"><Ico name="clock" /> Recent Activity</span>
                <button type="button" className="ca-card-link" onClick={() => onTab?.("history")}>
                  View All <Ico name="arrow" size={14} />
                </button>
              </div>
              <div className="ca-card-body">
                {view.activity.length === 0 ? (
                  <Blank>Nothing has happened on this account yet.</Blank>
                ) : (
                  <div className="ca-feed">
                    {view.activity.slice(0, 5).map((a) => {
                      const look = {
                        subscription: ["#e7f6ec", "#1d7a44", "plus"],
                        account: ["#eaf0fd", "#2d5bb9", "doc"],
                        ticket: ["#fdeaf1", "#b5306a", "headset"],
                        quotation: ["#fdf1e0", "#b4700f", "rupee"],
                        payment: ["#e6f6f6", "#14827d", "rupee"],
                        other: ["#f1f3f8", "#6b7383", "doc"],
                      }[a.kind] ?? ["#f1f3f8", "#6b7383", "doc"];
                      const [tint, fg, icon] = look as [string, string, string];
                      return (
                        <div key={a.id} className="ca-feed-row">
                          <span className="ca-feed-ico"
                            style={{ background: tint, color: fg }}>
                            <Ico name={icon} size={13} />
                          </span>
                          <span className="ca-feed-text">{a.text}</span>
                          <span className="ca-feed-when">{shortDate(a.at)}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>

        {/* ── RIGHT: THE RECORD ITSELF ──────────────────────────── */}
        <div className="ca-col">
          <section className="ca-card">
            <div className="ca-card-body">
              <div className="ca-side-tabs">
                <button type="button" className={`ca-side-tab${sideTab === "details" ? " on" : ""}`}
                  onClick={() => setSideTab("details")}>Customer Details</button>
                <button type="button" className={`ca-side-tab${sideTab === "contacts" ? " on" : ""}`}
                  onClick={() => setSideTab("contacts")}>
                  Contacts <span className="ca-tab-count">{view.counts.contacts}</span>
                </button>
                <button type="button" className={`ca-side-tab${sideTab === "more" ? " on" : ""}`}
                  onClick={() => setSideTab("more")}>Additional Info</button>
              </div>

              {sideTab === "details" ? (
                <div className="ca-fields">
                  <Field label="Customer ID *" hint="Allocated automatically. Prints on customer's documents.">
                    {/* READ ONLY ON PURPOSE. It is printed on every document
                        already sent; changing it orphans all of them. */}
                    <Input value={fields.code} readOnly />
                  </Field>

                  <Field label="Company name *">
                    <Input value={fields.company}
                      onChange={(e) => set("company")(e.target.value)} />
                  </Field>

                  <div className="ca-pair">
                    <Field label="Primary contact *">
                      <Input value={fields.contactName}
                        onChange={(e) => set("contactName")(e.target.value)} />
                    </Field>
                    <Field label="Email *">
                      <Input type="email" value={fields.email}
                        onChange={(e) => set("email")(e.target.value)} />
                    </Field>
                  </div>

                  <div className="ca-pair">
                    <Field label="Phone *">
                      <Input value={fields.phone}
                        onChange={(e) => set("phone")(e.target.value)} />
                    </Field>
                    <Field label="WhatsApp number">
                      <Input value={fields.whatsapp}
                        onChange={(e) => set("whatsapp")(e.target.value)} />
                    </Field>
                  </div>

                  <label style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13.5 }}>
                    <input
                      type="checkbox"
                      checked={fields.whatsappOptIn}
                      onChange={(e) => set("whatsappOptIn")(e.target.checked)}
                    />
                    Allow WhatsApp updates (quotes, invoices, renewals, tickets)
                  </label>

                  <span className="ca-eyebrow">Registration &amp; Tax</span>
                  <div className="ca-pair">
                    <Field label="GSTIN">
                      <Input value={fields.gstin}
                        onChange={(e) => set("gstin")(e.target.value.toUpperCase())} />
                    </Field>
                    <Field label="PAN">
                      <Input value={fields.pan}
                        onChange={(e) => set("pan")(e.target.value.toUpperCase())} />
                    </Field>
                  </div>

                  <div className="ca-pair">
                    <Field label="Customer type *">
                      <Select value={fields.type} onChange={(e) => set("type")(e.target.value)}>
                        {["Corporate", "SMB", "Government", "Education", "Individual"].map((o) =>
                          <option key={o} value={o}>{o}</option>)}
                      </Select>
                    </Field>
                    <Field label="Industry">
                      <Select value={fields.industry} onChange={(e) => set("industry")(e.target.value)}>
                        {["", "IT & Technology", "Manufacturing", "Healthcare", "Finance",
                          "Education", "Retail", "Other"].map((o) =>
                          <option key={o} value={o}>{o || "Not set"}</option>)}
                      </Select>
                    </Field>
                  </div>

                  <span className="ca-eyebrow">Addresses</span>
                  <div className="ca-addr-toggle">
                    <button type="button"
                      className={`ca-addr-btn${addressKind === "registered" ? " on" : ""}`}
                      onClick={() => setAddressKind("registered")}>Registered Address</button>
                    <button type="button"
                      className={`ca-addr-btn${addressKind === "billing" ? " on" : ""}`}
                      onClick={() => setAddressKind("billing")}>Billing Address</button>
                  </div>
                  {/* ONE FIELD, TWO ADDRESSES — and the toggle decides which
                      is being edited. Typing into the wrong one is how an
                      invoice goes to a closed office, so the active button
                      is the loud thing on this part of the form. */}
                  <Textarea
                    rows={4}
                    value={addressKind === "registered" ? fields.registeredAddress : fields.billingAddress}
                    onChange={(e) => (addressKind === "registered"
                      ? set("registeredAddress")(e.target.value)
                      : set("billingAddress")(e.target.value))}
                  />
                </div>
              ) : sideTab === "contacts" ? (
                <Blank>
                  {view.counts.contacts === 0
                    ? "No other contacts recorded."
                    : `${view.counts.contacts} contacts on this account.`}
                </Blank>
              ) : (
                <Blank>Notes, tags and the rest of the record.</Blank>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* ── FOOTER ──────────────────────────────────────────────── */}
      <div className="ca-foot">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button onClick={onSave} loading={saving}>Save Customer</Button>
      </div>
    </div>
  );
}

function Tile({
  ico, tint, fg, label, t,
}: { ico: string; tint: string; fg: string; label: string; t: AccountTile }) {
  return (
    <div className="ca-tile">
      <span className="ca-tile-head">
        <span className="ca-tile-ico" style={{ background: tint, color: fg }}>
          <Ico name={ico} size={14} />
        </span>
        <span className="ca-tile-label">{label}</span>
      </span>
      <span className="ca-tile-value num">{t.value}</span>
      <span className="ca-tile-sub">{t.sub}</span>
    </div>
  );
}

function Blank({ children }: { children: ReactNode }) {
  return <p style={{ margin: 0, padding: 16, fontSize: 13, color: "var(--muted, #6b7383)" }}>{children}</p>;
}

/* Re-exported so a caller building the view model counts tickets the same
   way the portal does, rather than inventing a second definition. */
export { openCount as openTicketCount, inProgressCount as ticketsInProgress };
export { money };
