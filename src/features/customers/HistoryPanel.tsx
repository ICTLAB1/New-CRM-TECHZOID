import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft, ArrowUpRight, Banknote, FileText, Mail, MessageCircle,
  RefreshCw, StickyNote, Wallet,
} from "lucide-react";
import { Chip } from "../../components/primitives";
import {
  customerHistory,
  type HistoryEmail, type HistoryEvent, type HistoryKind, type HistoryMessage,
} from "../../domain/customers/history";
import { loadCustomerMessages } from "../../data/whatsapp";
import { loadCustomerEmails } from "../../data/customerEmails";
import type { CustomerProfile } from "../../domain/customers/profile";

/**
 * Everything that has happened to this customer, newest first.
 *
 * REPORTED: "add all the customer history and conversations in customer
 * panel. this panel must be like we can get see everything of that
 * customer."
 *
 * The timeline itself is worked out in domain/customers/history.ts, which
 * explains at length why it is DERIVED from records that already exist
 * rather than read from a log. The short version: the `activities` table
 * is read by the loader and written by nothing, so switching on a logged
 * timeline would have shown every existing customer exactly as blank as
 * they are now.
 *
 * THE CONVERSATION IS LOADED SEPARATELY and folded in when it lands. It
 * lives in another table, and making the whole history wait on WhatsApp
 * would mean a customer's documents and payments appear late — or not at
 * all, on a workspace where WhatsApp has never been set up.
 */

const ICON: Record<HistoryKind, typeof FileText> = {
  quotation: FileText, proforma: FileText, invoice: FileText,
  payment: Banknote, advance: Wallet, renewal: RefreshCw,
  note: StickyNote, message: MessageCircle, email: Mail, activity: MessageCircle,
  stage: RefreshCw,
};

/** The day, as somebody says it. */
const day = (iso: string): string => {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

interface Props {
  profile: CustomerProfile;
  customerId: string;
  companyId: string | null;
}

export function HistoryPanel({ profile, customerId, companyId }: Props) {
  const [messages, setMessages] = useState<HistoryMessage[]>([]);
  /* Three states again, for the same reason as everywhere else here: "no
     messages" and "the conversation could not be read" look identical as
     an empty list and mean opposite things. */
  const [chat, setChat] = useState<"loading" | "ready" | "failed">("loading");

  /* EMAIL IS LOADED SEPARATELY FROM WHATSAPP, and both separately from the
     history itself. They are three different systems with three different
     ways of being unavailable — a workspace with no WhatsApp, a mailbox
     nobody has connected, a network that dropped one call — and making any
     of them wait on the others means a customer's documents and payments
     appear late or not at all because of something unrelated. */
  const [emails, setEmails] = useState<HistoryEmail[]>([]);
  const [mail, setMail] = useState<"loading" | "ready" | "failed" | "not-connected">("loading");
  const [mailPartial, setMailPartial] = useState("");

  useEffect(() => {
    if (!companyId || !customerId) { setChat("ready"); setMessages([]); return; }
    let live = true;
    setChat("loading");
    loadCustomerMessages(companyId, customerId, 200)
      .then((got) => {
        if (!live) return;
        setMessages(got.map((m) => ({
          id: m.id, direction: m.direction, at: m.at, body: m.body,
          template: m.template, status: m.status, documentName: m.documentName,
        })));
        setChat("ready");
      })
      .catch(() => { if (live) { setMessages([]); setChat("failed"); } });
    return () => { live = false; };
  }, [companyId, customerId]);

  /* TODAY, taken once per mount rather than per row. A renewal is dated
     when the term ENDS, so it sorts above everything that has actually
     happened — "Microsoft 365 renews · 28 Feb 2027" at the top of a list
     of history reads as the most recent event on the account. It belongs
     here, because what somebody wants from an account is what is coming
     as well as what is done, but it has to say which it is. */
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  useEffect(() => {
    if (!customerId) { setMail("ready"); setEmails([]); return; }
    let live = true;
    setMail("loading");
    loadCustomerEmails(customerId)
      .then((got) => {
        if (!live) return;
        if (got.needsMailbox) { setEmails([]); setMail("not-connected"); return; }
        setEmails(got.messages.map((m) => ({
          id: m.id, direction: m.direction, at: m.at,
          subject: m.subject, preview: m.preview, hasAttachments: m.hasAttachments,
        })));
        setMailPartial(got.partial ?? "");
        setMail("ready");
      })
      .catch(() => { if (live) { setEmails([]); setMail("failed"); } });
    return () => { live = false; };
  }, [customerId]);

  const events = useMemo(
    () => customerHistory(profile, messages, emails),
    [profile, messages, emails],
  );

  return (
    <div className="stack">
      {chat === "failed" ? (
        <div className="notice notice-warn">
          <span>
            The WhatsApp conversation could not be read, so it is missing from this list.
            Everything else below is complete.
          </span>
        </div>
      ) : null}

      {mail === "failed" ? (
        <div className="notice notice-warn">
          <span>
            The email with this customer could not be read, so it is missing from this list.
            Everything else below is complete.
          </span>
        </div>
      ) : null}

      {/* NOT A FAULT — nobody has connected a mailbox yet, which is a thing
          to do rather than a thing that went wrong, so it says so quietly
          and points at where it is done. */}
      {mail === "not-connected" ? (
        <p className="field-hint">
          Email is not shown because no Microsoft mailbox is connected. Connect one in
          Settings → Integrations and the correspondence with this customer appears here.
        </p>
      ) : null}

      {mailPartial ? (
        <div className="notice notice-warn">
          <span>Part of the mailbox could not be read, so some email may be missing.</span>
        </div>
      ) : null}

      {events.length === 0 ? (
        <p className="field-hint">
          {chat === "loading" || mail === "loading"
            ? "Looking…"
            : "Nothing has happened on this account yet. Quotations, invoices, payments, renewals, notes, email and WhatsApp messages all appear here as they happen."}
        </p>
      ) : (
        <ul className="plain-list">
          {events.map((e) => <Row key={e.id} event={e} today={today} />)}
        </ul>
      )}
    </div>
  );
}

function Row({ event, today }: { event: HistoryEvent; today: string }) {
  const upcoming = event.at.slice(0, 10) > today;
  const Icon = ICON[event.kind] ?? FileText;
  /* Which way a message went is the thing somebody scans this list for —
     "did they ever reply" — so it gets its own arrow rather than being
     buried in the wording. */
  const Arrow = event.direction === "in" ? ArrowDownLeft : event.direction === "out" ? ArrowUpRight : null;

  return (
    <li className="due-row">
      <div className="due-row-text">
        <strong>
          <Icon size={14} />{" "}
          {Arrow ? <Arrow size={12} /> : null}{" "}
          {event.title}
        </strong>
        {event.detail ? <span className="field-hint">{event.detail}</span> : null}
      </div>
      <Chip tone={upcoming ? "accent" : "neutral"}>
        {upcoming ? "Due " : ""}{day(event.at)}
      </Chip>
    </li>
  );
}
