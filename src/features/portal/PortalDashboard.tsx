import { useState, type ReactNode } from "react";
import "./portalShell.css";
import {
  categoryWord, isOpen as ticketIsOpen, statusTone, statusWord,
} from "../../domain/support/ticket";
import { money } from "../../domain/currency/format";

/**
 * The customer's portal, as the supplied design lays it out.
 *
 * A dark sidebar, a welcome banner, four figures, then the panels. Built
 * to the picture: the order of the navigation, the wording of the stat
 * cards, the columns of the subscription table and the six quick actions
 * are all as given, not as I would have arranged them.
 *
 * ── WHAT IS REAL AND WHAT IS NOT ────────────────────────────────────
 *
 * Everything on this page is rendered from props. There is no sample
 * data inside this file and nothing is invented at render time: a figure
 * with nothing behind it shows as an em dash, and a panel with nothing
 * in it says so. That matters more here than anywhere else in the
 * product, because this is the one screen a customer sees, and a
 * plausible-looking number they did not recognise is a phone call.
 *
 * ── WHY IT TAKES A VIEW MODEL RATHER THAN THE RAW PAYLOAD ───────────
 *
 * The server's portal response is an allowlist (netlify/lib/portalView.mjs).
 * This component names the fields it draws, so a field added to that
 * allowlist does not appear on the customer's screen until somebody puts
 * it here on purpose.
 */

/* ── WHAT THIS SCREEN DRAWS ──────────────────────────────────────── */

export interface PortalSubscription {
  id: string;
  product: string;
  /** Vendor mark, served from our own site. Null draws no image. */
  logo: string | null;
  plan: string;
  licences: number | null;
  status: string;
  /** ISO date, or "" when the plan does not renew (a perpetual licence). */
  renewsOn: string;
}

export interface PortalTenant {
  name: string;
  tenantId: string;
  primaryDomain: string;
  verifiedDomains: string[];
  status: string;
}

export interface PortalRenewal {
  id: string;
  product: string;
  logo: string | null;
  licences: number | null;
  on: string;
}

export interface PortalTicketRow {
  id: string;
  reference: string;
  subject: string;
  status: string;
  category: string;
  createdAt: string;
}

export interface PortalInvoiceRow {
  id: string;
  number: string;
  /** Null when the amount is not known here. Renders as an em dash, NOT
   *  as ₹0.00 — a zero on an invoice is a number the customer will act
   *  on, and "we could not work it out" is not zero. */
  amount: number | null;
  currency: string;
  status: string;
}

export interface PortalView {
  companyName: string;
  customerCode: string;
  subscriptions: PortalSubscription[];
  tenant: PortalTenant | null;
  renewals: PortalRenewal[];
  tickets: PortalTicketRow[];
  invoices: PortalInvoiceRow[];
  /** Licences added in the last 30 days, or null when not worked out. */
  newSubscriptions: number | null;
  newLicences: number | null;
}

export type PortalPage =
  | "dashboard" | "products" | "subscriptions" | "tenants" | "licences"
  | "tickets" | "invoices" | "quotations" | "documents"
  | "organisation" | "settings";

/* ── SMALL PIECES ────────────────────────────────────────────────── */

const DASH = "—";

const initials = (name: string): string =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";

const dayOf = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : String(d.getDate());
};

const monthOf = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
};

const longDate = (iso: string): string => {
  if (!iso) return DASH;
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

/** Icons, inline so the page needs no sprite and no network round trip. */
function Icon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
    box: <><path d="M21 8 12 3 3 8v8l9 5 9-5Z" /><path d="m3 8 9 5 9-5" /><path d="M12 13v8" /></>,
    cloud: <><path d="M17.5 19a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.34 9.5 4 4 0 0 0 7 17.5" /><path d="M12 12v8" /></>,
    users: <><circle cx="9" cy="8" r="3.2" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M17 11a3 3 0 1 0-1.5-5.6" /><path d="M18 20a5.6 5.6 0 0 0-2-4.3" /></>,
    ticket: <><path d="M3 9.5V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2.5a2.5 2.5 0 0 0 0 5V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2.5a2.5 2.5 0 0 0 0-5Z" /></>,
    receipt: <><path d="M5 3v18l2.5-1.6L10 21l2-1.6L14 21l2.5-1.6L19 21V3Z" /><path d="M8.5 8h7M8.5 12h7" /></>,
    doc: <><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z" /><path d="M14 2v5h5" /></>,
    building: <><path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16" /><path d="M15 9h3a2 2 0 0 1 2 2v10" /><path d="M8 7h3M8 11h3M8 15h3" /></>,
    gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.88.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.33-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.88-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.56 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" /></>,
    calendar: <><rect x="3" y="4.5" width="18" height="17" rx="2" /><path d="M3 10h18M8 2.5v4M16 2.5v4" /></>,
    headset: <><path d="M4 14v-2a8 8 0 1 1 16 0v2" /><path d="M4 14a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2Zm16 0a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2Z" /><path d="M18 18v.5a3.5 3.5 0 0 1-3.5 3.5H13" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
    bell: <><path d="M18 8a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7" /><path d="M10.3 20a2 2 0 0 0 3.4 0" /></>,
    check: <><path d="m4 12.5 5 5L20 6.5" /></>,
    copy: <><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
    arrow: <><path d="M5 12h13M13 6l6 6-6 6" /></>,
    cart: <><circle cx="9" cy="20" r="1.4" /><circle cx="18" cy="20" r="1.4" /><path d="M2 3h3l2.5 12h11L21 7H6" /></>,
    download: <><path d="M12 3v12" /><path d="m7 11 5 5 5-5" /><path d="M4 20h16" /></>,
    shield: <><path d="M12 2 4 5.5V11c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5.5Z" /><path d="m8.8 12 2.2 2.2 4.4-4.4" /></>,
  };
  return (
    <svg
      width="19" height="19" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? null}
    </svg>
  );
}

const NAV: { id: PortalPage; label: string; icon: string }[] = [
  { id: "dashboard", label: "Dashboard", icon: "grid" },
  /* Second, under the dashboard: it is the thing a customer is most
     likely to have come to do that they could not do before. */
  { id: "products", label: "Order Products", icon: "cart" },
  { id: "subscriptions", label: "My Subscriptions", icon: "box" },
  { id: "tenants", label: "Microsoft Tenants", icon: "cloud" },
  { id: "licences", label: "Licenses & Users", icon: "users" },
  { id: "tickets", label: "Support Tickets", icon: "ticket" },
  { id: "invoices", label: "Invoices & Payments", icon: "receipt" },
  { id: "quotations", label: "Quotations", icon: "doc" },
  { id: "documents", label: "Documents", icon: "doc" },
  { id: "organisation", label: "My Organization", icon: "building" },
  { id: "settings", label: "Profile & Settings", icon: "gear" },
];

/* The four promises in the banner, as supplied. */
const HERO_POINTS = [
  "Licensing & Subscriptions",
  "Tenant Management",
  "Deployment & Support",
  "Renewals & Optimization",
];

function StatusChip({ status }: { status: string }) {
  const s = status.toLowerCase();
  const tone = s === "active" || s === "verified"
    ? "good"
    : s.includes("expir") || s.includes("soon") ? "warn"
    : s === "cancelled" || s === "suspended" ? "warn" : "flat";
  return <span className={`cp-pill ${tone}`}>{status}</span>;
}

/* ── THE SCREEN ──────────────────────────────────────────────────── */

export function PortalDashboard({
  view,
  logo,
  partnerBadge = null,
  page = "dashboard",
  onNavigate,
  onAction,
  onSignOut,
  children,
}: {
  view: PortalView;
  /** Present only for a signed-in customer; see the button below. */
  onSignOut?: () => void;
  /** Our own logo, by absolute URL from our own site. */
  logo: string | null;
  /** The Microsoft Solutions Partner badge, supplied — never drawn by
   *  us. Absent renders nothing; the badge is a trademark and is shown
   *  only when a real file has been uploaded for it. */
  partnerBadge?: string | null;
  page?: PortalPage;
  onNavigate?: (page: PortalPage) => void;
  onAction?: (action: string) => void;
  /* What every page but the dashboard shows. The shell — sidebar, top
     bar, navigation — is the same on all of them, and the dashboard's
     own body is one page among several rather than the only thing this
     component can draw. */
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  const openTickets = view.tickets.filter(ticketIsOpen).length;
  const inProgress = view.tickets.filter((t) => t.status === "in_progress").length;
  const activeSubs = view.subscriptions.filter(
    (s) => s.status.toLowerCase() === "active").length;

  /* Seats across every subscription that states one. A subscription with
     no licence count contributes nothing rather than zero — the two read
     the same in a total and mean very different things. */
  const totalLicences = view.subscriptions.reduce(
    (sum, s) => sum + (typeof s.licences === "number" ? s.licences : 0), 0);

  const copyTenant = async () => {
    if (!view.tenant?.tenantId) return;
    try {
      await navigator.clipboard.writeText(view.tenant.tenantId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* Clipboard refused — an insecure context, or permission denied.
         The id is on screen and can be selected, so this is not worth
         an error message. */
    }
  };

  const go = (p: PortalPage) => onNavigate?.(p);
  const act = (a: string) => onAction?.(a);

  return (
    <div className="cp-shell">
      {/* ── SIDEBAR ─────────────────────────────────────────────── */}
      <aside className="cp-side">
        <div className="cp-brand">
          {logo
            ? <img src={logo} alt="TechZoid Technologies" />
            : <strong style={{ color: "#fff", fontSize: 18 }}>TechZoid Technologies</strong>}
          <span className="cp-brand-tag">Connect, Communicate &amp; Collaborate</span>
        </div>

        <nav className="cp-nav" aria-label="Portal">
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`cp-nav-item${page === item.id ? " on" : ""}`}
              aria-current={page === item.id ? "page" : undefined}
              onClick={() => go(item.id)}
            >
              <span className="cp-nav-icon"><Icon name={item.icon} /></span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="cp-side-foot">
          <div className="cp-help">
            <span className="cp-help-title">Need Help?</span>
            <span className="cp-help-body">Our team is here for you.</span>
            <button type="button" className="cp-help-btn" onClick={() => act("raise-ticket")}>
              Create Support Ticket →
            </button>
          </div>
          {/* SUPPLIED ARTWORK ONLY. Partner marks are trademarks; this
              renders the file we were given or nothing at all. It is
              never drawn, approximated or redrawn in CSS. */}
          {partnerBadge
            ? <div className="cp-partner"><img src={partnerBadge} alt="Microsoft Solutions Partner" /></div>
            : null}
        </div>
      </aside>

      <div className="cp-main">
        {/* ── TOP BAR ───────────────────────────────────────────── */}
        <header className="cp-top">
          <h1 className="cp-top-title">Customer Portal</h1>

          <div className="cp-search">
            <Icon name="search" />
            <input
              type="search"
              placeholder="Search subscriptions, invoices, tickets..."
              aria-label="Search your account"
            />
          </div>

          <button
            type="button"
            className="cp-copy"
            aria-label={openTickets > 0 ? `${openTickets} open tickets` : "Notifications"}
            onClick={() => go("tickets")}
          >
            <Icon name="bell" />
          </button>

          <div className="cp-who">
            <span className="cp-avatar">{initials(view.companyName)}</span>
            <span>
              <span className="cp-who-name">{view.companyName}</span>
              <br />
              <span className="cp-who-sub">
                {view.customerCode ? `Customer ID: ${view.customerCode}` : "Customer"}
              </span>
            </span>
          </div>

          {/* ONLY WHEN SIGNED IN. Somebody reading a link from a
              quotation has nothing to sign out of, and a button that
              did nothing would be worse than no button. */}
          {onSignOut ? (
            <button type="button" className="cp-signout" onClick={onSignOut}>
              Sign out
            </button>
          ) : null}
        </header>

        <div className="cp-work">
          {/* ANY PAGE BUT THE DASHBOARD draws its own body inside the
              same shell, so the sidebar and the top bar do not blink
              between pages and the navigation stays where it was. */}
          {page !== "dashboard" && children ? children : (
          <>
          {/* ── WELCOME BANNER ──────────────────────────────────── */}
          <section className="cp-hero">
            <div className="cp-hero-main">
              <h2>Welcome, {view.companyName}</h2>
              <p>
                Manage your Microsoft subscriptions, tenants, licenses, support and
                billing — all in one place with TechZoid Technologies.
              </p>
            </div>
            <div className="cp-hero-aside">
              {partnerBadge
                ? <img src={partnerBadge} alt="Microsoft Solutions Partner" style={{ height: 62 }} />
                : null}
              <div className="cp-hero-rule" />
              <div className="cp-hero-list">
                {HERO_POINTS.map((p) => (
                  <span key={p} className="cp-hero-point">
                    <span className="cp-hero-tick"><Icon name="check" /></span>
                    {p}
                  </span>
                ))}
              </div>
            </div>
          </section>

          {/* ── THE FOUR FIGURES ────────────────────────────────── */}
          <section className="cp-stats">
            <Stat
              icon="box" tint="#eef1fe" stroke="#4f63d2"
              label="Active Subscriptions" value={activeSubs}
              foot={view.newSubscriptions
                ? <span className="cp-pill good">↑ {view.newSubscriptions} new</span>
                : null}
            />
            <Stat
              icon="users" tint="#eaf4fd" stroke="#2b7cc4"
              label="Total Licenses" value={totalLicences}
              foot={view.newLicences
                ? <span className="cp-pill good">↑ +{view.newLicences}</span>
                : null}
            />
            <Stat
              icon="calendar" tint="#fdf0e4" stroke="#c8761a"
              label="Renewals Due" sub="(Next 90 Days)" value={view.renewals.length}
              foot={view.renewals.length > 0
                ? <span className="cp-pill warn">⚠ Action Required</span>
                : null}
            />
            <Stat
              icon="ticket" tint="#eaf0fe" stroke="#3f63c8"
              label="Open Support Tickets" value={openTickets}
              foot={inProgress > 0
                ? <span className="cp-pill info">{inProgress} In Progress</span>
                : null}
            />
          </section>

          {/* ── SUBSCRIPTIONS + TENANT ──────────────────────────── */}
          <div className="cp-grid two">
            <section className="cp-panel">
              <div className="cp-panel-head">
                <span className="cp-panel-title">
                  <Icon name="box" /> My Subscriptions
                </span>
                <button type="button" className="cp-panel-link" onClick={() => go("subscriptions")}>
                  View All <Icon name="arrow" />
                </button>
              </div>
              <div className="cp-panel-body flush">
                {view.subscriptions.length === 0 ? (
                  <Blank>Nothing is running on your account yet.</Blank>
                ) : (
                  <table className="cp-table">
                    <thead>
                      <tr>
                        <th>Product / Subscription</th>
                        <th>Plan</th>
                        <th>Licenses</th>
                        <th>Status</th>
                        <th>Renewal Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.subscriptions.slice(0, 5).map((s) => (
                        <tr key={s.id}>
                          <td>
                            <span className="cp-product">
                              {s.logo ? <img src={s.logo} alt="" /> : null}
                              {s.product}
                            </span>
                          </td>
                          <td>{s.plan || DASH}</td>
                          <td>{typeof s.licences === "number" ? s.licences : DASH}</td>
                          <td><StatusChip status={s.status} /></td>
                          {/* A perpetual licence does not renew. An em dash
                              says so; a blank cell looks like missing data. */}
                          <td>{s.renewsOn ? longDate(s.renewsOn) : DASH}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>

            <section className="cp-panel">
              <div className="cp-panel-head">
                <span className="cp-panel-title">
                  <Icon name="cloud" /> Microsoft Tenant Details
                </span>
                <button type="button" className="cp-panel-link" onClick={() => go("tenants")}>
                  Manage Tenant <Icon name="arrow" />
                </button>
              </div>
              <div className="cp-panel-body">
                {!view.tenant ? (
                  <Blank>No Microsoft tenant is linked to your account yet.</Blank>
                ) : (
                  <div className="cp-kv">
                    <Row k="Tenant Name" v={view.tenant.name} />
                    <div className="cp-kv-row">
                      <span className="cp-kv-key">Tenant ID</span>
                      <span className="cp-kv-val mono">{view.tenant.tenantId || DASH}</span>
                      {view.tenant.tenantId ? (
                        <button
                          type="button" className="cp-copy" onClick={copyTenant}
                          aria-label="Copy tenant ID"
                        >
                          <Icon name={copied ? "check" : "copy"} />
                        </button>
                      ) : <span />}
                    </div>
                    <Row k="Primary Domain" v={view.tenant.primaryDomain} />
                    {/* BOTH ROWS ARE CONDITIONAL. Nothing in this CRM
                        records which of a tenant's domains Microsoft has
                        verified, or a tenant status of any kind. An
                        empty row reads as "none", which is a claim; a
                        missing row reads as what it is, which is that we
                        do not hold the answer. */}
                    {view.tenant.verifiedDomains.length > 0 ? (
                      <Row
                        k="Verified Domain(s)"
                        v={view.tenant.verifiedDomains.join(", ")}
                      />
                    ) : null}
                    {view.tenant.status ? (
                      <div className="cp-kv-row">
                        <span className="cp-kv-key">Status</span>
                        <span className="cp-kv-val"><StatusChip status={view.tenant.status} /></span>
                        <span />
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* ── RENEWALS + TICKETS + INVOICES ───────────────────── */}
          <div className="cp-grid three">
            <section className="cp-panel">
              <div className="cp-panel-head">
                <span className="cp-panel-title"><Icon name="calendar" /> Upcoming Renewals</span>
                <button type="button" className="cp-panel-link" onClick={() => go("subscriptions")}>
                  View All <Icon name="arrow" />
                </button>
              </div>
              <div className="cp-panel-body flush">
                {view.renewals.length === 0 ? (
                  <Blank>Nothing comes up for renewal in the next 90 days.</Blank>
                ) : view.renewals.slice(0, 4).map((r) => (
                  <div key={r.id} className="cp-list-row">
                    {r.logo ? <img src={r.logo} alt="" width={20} height={20} /> : null}
                    <span className="cp-list-main">
                      <span className="cp-list-title">{r.product}</span>
                      <span className="cp-list-sub">
                        {typeof r.licences === "number" ? `${r.licences} Licenses` : DASH}
                      </span>
                    </span>
                    <span className="cp-datebox">
                      <span className="cp-datebox-day">{dayOf(r.on)}</span>
                      <br />
                      <span className="cp-datebox-mon">{monthOf(r.on)}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="cp-panel">
              <div className="cp-panel-head">
                <span className="cp-panel-title"><Icon name="headset" /> Recent Support Tickets</span>
                <button type="button" className="cp-panel-link" onClick={() => go("tickets")}>
                  View All <Icon name="arrow" />
                </button>
              </div>
              <div className="cp-panel-body flush">
                {view.tickets.length === 0 ? (
                  <Blank>You haven&rsquo;t raised any tickets.</Blank>
                ) : view.tickets.slice(0, 4).map((t) => (
                  <div key={t.id} className="cp-list-row">
                    <span className="cp-ref">#{t.reference}</span>
                    <span className="cp-list-main">
                      <span className="cp-list-title">{t.subject}</span>
                      <span className="cp-list-sub">{categoryWord(t.category)}</span>
                    </span>
                    <span className={`cp-pill ${
                      statusTone(t.status) === "good" ? "good"
                        : statusTone(t.status) === "accent" ? "info"
                        : statusTone(t.status) === "warn" ? "warn" : "flat"}`}
                    >
                      {statusWord(t.status)}
                    </span>
                    <span className="cp-list-sub">{longDate(t.createdAt)}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="cp-panel">
              <div className="cp-panel-head">
                <span className="cp-panel-title"><Icon name="doc" /> Recent Invoices</span>
                <button type="button" className="cp-panel-link" onClick={() => go("invoices")}>
                  View All <Icon name="arrow" />
                </button>
              </div>
              <div className="cp-panel-body flush">
                {view.invoices.length === 0 ? (
                  <Blank>No invoices yet.</Blank>
                ) : view.invoices.slice(0, 4).map((i) => (
                  <div key={i.id} className="cp-list-row">
                    <span className="cp-list-main">
                      <span className="cp-list-title">{i.number}</span>
                    </span>
                    <span className="num" style={{ fontWeight: 570 }}>
                      {i.amount === null ? DASH : money(i.amount, i.currency)}
                    </span>
                    <StatusChip status={i.status} />
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* ── QUICK ACTIONS ───────────────────────────────────── */}
          <section className="cp-panel">
            <div className="cp-panel-head">
              <span className="cp-panel-title"><Icon name="shield" /> Quick Actions</span>
            </div>
            <div className="cp-panel-body">
              <div className="cp-actions">
                <Action id="buy-licences" icon="cart" label="Buy / Add Licenses" bg="#e9f0fd" fg="#2d5bb9" onAct={act} />
                <Action id="request-quote" icon="doc" label="Request a Quote" bg="#f0eafd" fg="#6a42c4" onAct={act} />
                <Action id="raise-ticket" icon="headset" label="Raise Support Ticket" bg="#e6f7ee" fg="#1d7a44" onAct={act} />
                <Action id="download-documents" icon="download" label="Download Documents" bg="#fdf1e0" fg="#b4700f" onAct={act} />
                <Action id="manage-users" icon="users" label="Manage Users" bg="#fde9f0" fg="#b5306a" onAct={act} />
                <Action id="update-tenant" icon="gear" label="Update Tenant Details" bg="#ebeefc" fg="#4354b5" onAct={act} />
              </div>
            </div>
          </section>
          </>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({
  icon, tint, stroke, label, sub, value, foot,
}: {
  icon: string; tint: string; stroke: string;
  label: string; sub?: string; value: number; foot: ReactNode;
}) {
  return (
    <div className="cp-stat">
      <span className="cp-stat-icon" style={{ background: tint, color: stroke }}>
        <Icon name={icon} />
      </span>
      <span className="cp-stat-body">
        <span className="cp-stat-label">
          {label}{sub ? <span className="cp-who-sub"> {sub}</span> : null}
        </span>
        <span className="cp-stat-value num">{value}</span>
        {foot ? <span className="cp-stat-foot">{foot}</span> : null}
      </span>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="cp-kv-row">
      <span className="cp-kv-key">{k}</span>
      <span className="cp-kv-val">{v || DASH}</span>
      <span />
    </div>
  );
}

function Action({
  id, icon, label, bg, fg, onAct,
}: {
  id: string; icon: string; label: string; bg: string; fg: string;
  onAct: (a: string) => void;
}) {
  return (
    <button type="button" className="cp-action" style={{ background: bg, color: fg }} onClick={() => onAct(id)}>
      <Icon name={icon} />
      {label}
    </button>
  );
}

/** Says what is absent, rather than leaving a panel looking broken. */
function Blank({ children }: { children: ReactNode }) {
  return (
    <p className="cp-list-sub" style={{ padding: "18px", margin: 0 }}>{children}</p>
  );
}
