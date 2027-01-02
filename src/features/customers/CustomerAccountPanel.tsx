import type { ReactNode } from "react";
import "./accountPanel.css";

/**
 * The customer account panel, as the supplied design lays it out.
 *
 * ── WHY THIS FILE IS A SET OF PIECES AND NOT ONE COMPONENT ──────────
 *
 * It began as a single component that drew the whole panel from a view
 * model. It looked right and did nothing: the account that people
 * actually use — saving the record, filing an invoice, recording a
 * payment, issuing a receipt voucher, the statement, the portal links,
 * the Microsoft tenants, the attachments — is sixteen hundred lines of
 * working behaviour in CustomerSheet, and a second panel beside it
 * would have been a handsome screen nobody could do their job on.
 *
 * So the design won and the duplicate lost. These are the design's
 * parts — the identity card, the action row, the six figures, the tab
 * strip, the two-column body — with no state and no opinions about
 * what goes in them. CustomerSheet wears them over the behaviour it
 * already had.
 *
 * Nothing here fetches, computes or decides. A figure arrives already
 * formatted, and a figure with nothing behind it arrives as an em dash,
 * because "none" and "we did not look" are different answers and only
 * one of them should stop somebody checking.
 */

/* ── THE IDENTITY CARD ───────────────────────────────────────────── */

export interface AccountContact {
  name: string;
  role?: string;
  phone?: string;
  email?: string;
}

export function AccountIdentity({
  name, statusLabel, statusTone = "good", code, since, type, vendors, contact,
}: {
  name: string;
  statusLabel: string;
  statusTone?: "good" | "warn" | "bad" | "neutral" | "info";
  code?: string;
  /** Already formatted for reading. "" draws nothing — "Since —" is a
   *  blank pretending to be a fact. */
  since?: string;
  type?: string;
  /** "Microsoft, Adobe, Autodesk", or "" when nothing is known. */
  vendors?: string;
  contact?: AccountContact;
}) {
  return (
    <div className="ca-id">
      <span className="ca-id-mark" aria-hidden="true"><Ico name="building" size={28} /></span>

      <div className="ca-id-main">
        <span className="ca-id-name">{name}</span>
        <div className="ca-id-row">
          <Pill tone={statusTone}>● {statusLabel}</Pill>
          {code ? <Pill tone="neutral">{code}</Pill> : null}
          {since ? <span className="ca-id-meta">Since {since}</span> : null}
        </div>
        {type || vendors ? (
          <span className="ca-id-meta">
            {type}
            {type && vendors ? "  |  " : ""}
            {vendors}
          </span>
        ) : null}
      </div>

      {contact ? (
        <div className="ca-id-contact">
          <span className="ca-id-contact-line">
            <Ico name="user" />
            <span className="ca-id-contact-name">{contact.name}</span>
          </span>
          {contact.role ? (
            <span className="ca-id-contact-line" style={{ paddingLeft: 26 }}>
              <span className="ca-id-meta">{contact.role}</span>
            </span>
          ) : null}
          {contact.phone ? (
            <a className="ca-id-contact-line" href={`tel:${contact.phone}`}>
              <Ico name="phone" />{contact.phone}
            </a>
          ) : null}
          {contact.email ? (
            <a className="ca-id-contact-line" href={`mailto:${contact.email}`}>
              <Ico name="mail" />{contact.email}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ── THE ACTION ROW ──────────────────────────────────────────────── */

export function AccountActions({ children }: { children: ReactNode }) {
  return <div className="ca-actions">{children}</div>;
}

/**
 * One action.
 *
 * A BUTTON, not a link dressed as one, and it carries `title` through so
 * a disabled action can say WHY. "Save this customer first" typed into a
 * tooltip is the difference between a button that looks broken and one
 * that is waiting for something.
 */
export function AccountAct({
  icon, caret, primary, onClick, disabled, title, children,
}: {
  icon?: string;
  caret?: boolean;
  primary?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`ca-act${primary ? " primary" : ""}`}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {icon ? <Ico name={icon} /> : null}
      {children}
      {caret ? <Ico name="caret" size={15} /> : null}
    </button>
  );
}

/* ── THE SIX FIGURES ─────────────────────────────────────────────── */

export interface AccountTile {
  key: string;
  icon: string;
  tint: string;
  fg: string;
  label: string;
  /** Already formatted. An em dash when there is nothing behind it. */
  value: ReactNode;
  /** The line underneath, or "" for none. */
  sub?: ReactNode;

  /**
   * Where this tile goes when it is clicked.
   *
   * A tile saying "Quotes 1" is the obvious place to press to see the
   * quote, and it did nothing — the tiles were plain <div>s, so the
   * number was a dead end and the only way through was the tab strip.
   *
   * ABSENT MEANS NOT CLICKABLE, AND THAT IS DELIBERATE. Open tickets has
   * nowhere to go inside this panel — there is no tickets tab. A tile
   * that takes a hover and a cursor and then does nothing teaches people
   * that none of them work, so it stays a plain tile and looks like one.
   */
  onOpen?: () => void;
}

export function AccountTiles({ tiles }: { tiles: AccountTile[] }) {
  return (
    <div className="ca-tiles">
      {tiles.map((t) => {
        const body = (
          <>
            <span className="ca-tile-head">
              <span className="ca-tile-ico" style={{ background: t.tint, color: t.fg }}>
                <Ico name={t.icon} size={14} />
              </span>
              <span className="ca-tile-label">{t.label}</span>
            </span>
            <span className="ca-tile-value num">{t.value}</span>
            {t.sub ? <span className="ca-tile-sub">{t.sub}</span> : null}
          </>
        );

        /* A REAL BUTTON, not a div with an onClick. It is reachable by
           Tab, it fires on Enter and Space, and a screen reader calls it
           a button — none of which a clickable div does. */
        return t.onOpen
          ? (
            <button
              type="button"
              className="ca-tile ca-tile-go"
              key={t.key}
              onClick={t.onOpen}
              /* The count alone would be read as a bare number. */
              aria-label={`${t.label}: ${String(t.value)}. Open.`}
            >
              {body}
            </button>
          )
          : <div className="ca-tile" key={t.key}>{body}</div>;
      })}
    </div>
  );
}

/* ── THE TAB STRIP ───────────────────────────────────────────────── */

export function AccountTabs<T extends string>({
  tabs, active, onSelect, label = "This account",
}: {
  tabs: { id: T; label: string; count?: number }[];
  active: T;
  onSelect: (id: T) => void;
  label?: string;
}) {
  return (
    <nav className="ca-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={active === t.id}
          className={`ca-tab${active === t.id ? " on" : ""}`}
          onClick={() => onSelect(t.id)}
        >
          {t.label}
          {/* A COUNT ONLY WHERE THERE IS ONE. `count != null` rather than
              a truth test, so a genuine nought still prints: "Invoices 0"
              is an answer, and a tab that hides it leaves somebody
              opening it to find out. */}
          {t.count != null ? <span className="ca-tab-count">{t.count}</span> : null}
        </button>
      ))}
    </nav>
  );
}

/* ── THE BODY ────────────────────────────────────────────────────── */

/** The two columns: the account on the left, the record's fields right. */
export function AccountBody({ main, side }: { main: ReactNode; side: ReactNode }) {
  return (
    <div className="ca-body">
      <div className="ca-col">{main}</div>
      <div className="ca-col">{side}</div>
    </div>
  );
}

/** A card in either column, with the design's heading and "View All". */
export function AccountCard({
  title, icon, link, onLink, children, flush,
}: {
  title: ReactNode;
  icon?: string;
  link?: string;
  onLink?: () => void;
  children: ReactNode;
  flush?: boolean;
}) {
  return (
    <section className="ca-card">
      {title ? (
        <div className="ca-card-head">
          <span className="ca-card-title">
            {icon ? <Ico name={icon} /> : null}{title}
          </span>
          {link && onLink ? (
            <button type="button" className="ca-card-link" onClick={onLink}>
              {link} <Ico name="arrow" size={14} />
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={`ca-card-body${flush ? " flush" : ""}`}>{children}</div>
    </section>
  );
}

/* ── SMALL PIECES ────────────────────────────────────────────────── */

export function Pill({
  tone, children,
}: {
  tone: "good" | "warn" | "bad" | "neutral" | "info";
  children: ReactNode;
}) {
  const bg = {
    good: "#e8f7ed", warn: "#fdf0dd", bad: "#fdeaea",
    neutral: "#f1f3f8", info: "#e8effc",
  }[tone];
  const fg = {
    good: "#1d7a3d", warn: "#935c0a", bad: "#b4302f",
    neutral: "#6b7383", info: "#27508f",
  }[tone];
  return (
    <span style={{
      background: bg, color: fg, fontSize: 11.5, fontWeight: 600,
      padding: "3px 9px", borderRadius: 999, whiteSpace: "nowrap",
      display: "inline-flex", alignItems: "center", gap: 4,
    }}>{children}</span>
  );
}

/** The design's line icons, inline so the panel needs no sprite. */
export function Ico({ name, size = 17 }: { name: string; size?: number }) {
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
    receipt: <><path d="M5 3v18l2.5-1.6L10 21l2-1.6L14 21l2.5-1.6L19 21V3Z" /><path d="M8.5 8h7M8.5 12h7" /></>,
    refresh: <><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /><path d="M3 21v-5h5" /></>,
    cloud: <><path d="M17.5 19a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.34 9.5 4 4 0 0 0 7 17.5" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>,
    box: <><path d="M21 8 12 3 3 8v8l9 5 9-5Z" /><path d="m3 8 9 5 9-5" /></>,
    wallet: <><path d="M3 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1" /><rect x="3" y="7" width="18" height="13" rx="2" /><circle cx="16.5" cy="13.5" r="1.2" /></>,
    arrow: <><path d="M5 12h13M13 6l6 6-6 6" /></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">{p[name] ?? null}</svg>
  );
}
