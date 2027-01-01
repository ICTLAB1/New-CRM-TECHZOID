import { Building2, FileText, Headset, Layers, Mail, Phone, ReceiptText, RefreshCw, User } from "lucide-react";
import { moneyList } from "../../domain/currency/format";
import { fmtDate } from "../../domain/dates";
import type { AccountSummary, Tally } from "../../domain/customers/accountSummary";
import type { ProfileContact } from "../../domain/customers/profile";

/**
 * Who this customer is, and the four figures somebody opened them for.
 *
 * WHY IT IS AT THE TOP. "How much have we quoted them, how much have we
 * billed them, what are they running, when does it renew" were all on the
 * record already — spread down a page of panels, countable only by
 * reading. The answer to each is one number, and a number that has to be
 * worked out by eye is a number nobody has.
 *
 * THE PRIMARY CONTACT IS UP HERE TOO, with their phone and their email,
 * because the commonest reason to open a customer is to ring somebody at
 * it, and that was eleven fields down a form.
 */

const STAGE_TONE: Record<string, string> = {
  customer: "good", won: "good", negotiation: "accent", quoted: "accent",
  lead: "neutral", contacted: "neutral", qualified: "neutral", lost: "bad",
};

/** "Active customer", "Lead", "Lost" — what a person would say, not a key. */
function stageLabel(stage: string | undefined): string {
  const s = String(stage ?? "").trim();
  if (!s) return "Open";
  if (s.toLowerCase() === "customer") return "Active customer";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A figure, or the honest reason there isn't one. */
function tallyValue(t: Tally): string {
  if (t.count === 0) return "—";
  /* NOT ADDED UP ACROSS CURRENCIES. The count is still true; the sum is
     not, and printing one anyway is how a wrong figure reaches a meeting. */
  if (t.mixedCurrency) return "more than one currency";
  return moneyList(t.value, t.currency);
}

function Tile({ icon, label, figure, under, tone }: {
  icon: React.ReactNode;
  label: string;
  figure: React.ReactNode;
  under?: React.ReactNode;
  /* Which figure this is, NOT how it is doing -- see --cat-* in
     tokens.css. The colour is a finding aid; the label is the fact. */
  tone?: "quote" | "bill" | "hold" | "term";
}) {
  return (
    <div className="acct-tile" data-tone={tone}>
      <div className="acct-tile-top">
        <span className="acct-tile-icon" aria-hidden="true">{icon}</span>
        <span className="acct-tile-label">{label}</span>
      </div>
      <div className="acct-tile-figure">{figure}</div>
      {under ? <div className="acct-tile-under">{under}</div> : null}
    </div>
  );
}

export function AccountHeader({
  name, stage, since, contact, summary, actions, tickets,
}: {
  name: string;
  stage?: string;
  /** When they became a record here. "" when nothing recorded it. */
  since?: string;
  contact?: ProfileContact;
  summary: AccountSummary;
  /** The buttons that act on this account — upload, send, and so on. */
  actions?: React.ReactNode;
  /** What support is carrying for them. Undefined when the tickets were
   *  not loaded, which draws an em dash rather than a reassuring zero:
   *  "no open tickets" and "we did not look" are different answers, and
   *  only one of them should stop somebody checking. */
  tickets?: { open: number; inProgress: number };
}) {
  return (
    <div className="stack-wide">
      <div className="acct-head">
        <div className="acct-id">
          <span className="acct-avatar" aria-hidden="true"><Building2 size={22} /></span>
          <div>
            <div className="acct-name">{name}</div>
            <div className="acct-meta">
              <span className={`chip ${STAGE_TONE[String(stage ?? "").toLowerCase()] ?? "neutral"}`}>
                {stageLabel(stage)}
              </span>
              {/* Only when it is known. "Customer since —" is a blank
                  pretending to be a fact. */}
              {since ? <span className="muted">Customer since {fmtDate(since)}</span> : null}
            </div>
          </div>
        </div>

        {contact ? (
          <div className="acct-contact">
            <div className="acct-contact-line">
              <User size={14} aria-hidden="true" />
              <div>
                <strong>{contact.name}</strong>
                {contact.role ? <div className="muted">{contact.role}</div> : null}
              </div>
            </div>
            {contact.phone ? (
              <a className="acct-contact-line" href={`tel:${contact.phone}`}>
                <Phone size={14} aria-hidden="true" />{contact.phone}
              </a>
            ) : null}
            {contact.email ? (
              <a className="acct-contact-line" href={`mailto:${contact.email}`}>
                <Mail size={14} aria-hidden="true" />{contact.email}
              </a>
            ) : null}
          </div>
        ) : null}

        {actions ? <div className="acct-actions">{actions}</div> : null}
      </div>

      <div className="acct-tiles">
        <Tile
          icon={<FileText size={15} />}
          label="Quoted"
          tone="quote"
          figure={summary.quotes.count}
          under={tallyValue(summary.quotes)}
        />
        <Tile
          icon={<ReceiptText size={15} />}
          label="Invoiced"
          tone="bill"
          figure={summary.invoices.count}
          under={tallyValue(summary.invoices)}
        />
        <Tile
          icon={<Layers size={15} />}
          label="Products held"
          tone="hold"
          figure={summary.products.lines}
          under={summary.products.seats > 0
            ? `${summary.products.seats.toLocaleString("en-IN")} seats`
            : "no seat count"}
        />
        <Tile
          icon={<RefreshCw size={15} />}
          label="Next renewal"
          tone="term"
          figure={summary.nextRenewal?.on ? fmtDate(summary.nextRenewal.on) : "—"}
          under={summary.nextRenewal?.product ?? "nothing on a term"}
        />
        {/* SUPPORT, ON THE ACCOUNT PANEL. The one number that says
            whether this customer is currently unhappy, beside the ones
            that say what they have bought. Somebody about to ring them
            about a renewal should not have to open another screen to
            find out that two of their tickets are still open. */}
        <Tile
          icon={<Headset size={15} />}
          label="Open tickets"
          tone="term"
          figure={tickets ? tickets.open : "—"}
          under={!tickets
            ? "not loaded"
            : tickets.inProgress > 0
              ? `${tickets.inProgress} in progress`
              : tickets.open > 0 ? "waiting on us" : "nothing open"}
        />
      </div>
    </div>
  );
}
