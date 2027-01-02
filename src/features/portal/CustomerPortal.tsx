import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, Card, Chip, Empty, Field, Input, Textarea } from "../../components/primitives";
import { computeDocument } from "../../domain/tax/compute";
import { documentModelFor } from "../quotations/useDocumentModel";
import { downloadPdf } from "../../documents/pdf/deliver";
import { loadArabicFont } from "../../documents/pdf/arabicFont";
import { DOC_IMAGES } from "../../app/demoData";
import type { SalesDocument } from "../../domain/documents/create";
import { money } from "../../domain/currency/format";
import { readPortalToken } from "../../domain/portal/token";
import { clearSession, readSession } from "../../domain/portal/session";
/* ALIASED ON PURPOSE. This file already exports its own statusTone for
   DOCUMENTS (a quotation that is "sent" is amber — it is waiting on the
   reader). Tickets have their own statuses and their own colours, and the
   two must not be confused: letting the ticket palette near a document
   chip would quietly recolour every quotation on the page. */
import {
  TICKET_CATEGORIES,
  categoryWord as ticketCategoryWord,
  draftProblem,
  isOpen as ticketIsOpen,
  statusTone as ticketStatusTone,
  statusWord as ticketStatusWord,
  type TicketCategory,
} from "../../domain/support/ticket";
import type { LineItem } from "../../domain/tax/types";
import { fnPath } from "../../data/functions";
import { PortalDashboard, type PortalPage, type PortalView } from "./PortalDashboard";
import { PortalProducts } from "./PortalProducts";
import {
  dashboardView, tenantCount,
  type ViewSubscription, type ViewTenant,
} from "../../domain/portal/view";

/**
 * What the customer sees.
 *
 * Reached at `?portal=<token>`, outside the CRM shell entirely — no sign-in,
 * no navigation, nothing of the application around it. The person reading
 * this has never seen the CRM, is probably on a phone, and came here from a
 * link in an email to answer one question: is this the price, and do I say
 * yes.
 *
 * THE DATA HERE IS ALREADY REDACTED. Everything on this page came out of
 * /.netlify/functions/portal, which builds its response from an allowlist
 * (netlify/lib/portalView.mjs). This component cannot show what it was not
 * sent, and it must not start fetching anything else — the redaction lives on
 * the server precisely so that a mistake in a component cannot leak.
 */

/**
 * How this page proves who it is.
 *
 * ── WHY AN OBJECT AND NOT A STRING ───────────────────────────────────
 *
 * There are two ways into the portal — the link on a quotation, and a
 * user ID and password — and everything below the top of this file
 * needs to pass one of them on: the document list, the download, the
 * answer on a quotation, the support ticket. Threading a bare `token`
 * and a bare `session` side by side through all of them would mean
 * every call site deciding again which to use, and the one that got it
 * wrong would be a download that works signed out and fails signed in.
 *
 * So the decision is made ONCE, in credQuery and credBody, and what
 * travels is the pair.
 */
export interface PortalCred {
  /** From the URL: /p/<token>. "" when signed in. */
  token: string;
  /** From storage, after a sign-in. "" when following a link. */
  session: string;
}

/* THE SESSION WINS WHEN BOTH ARE PRESENT — a signed-in customer
   following an old link in their own inbox sends both, and the session
   is the stronger claim: somebody proved they know the password, and it
   survives the link expiring. Matches netlify/lib/portalCaller.mjs. */
export const credQuery = (c: PortalCred): string =>
  c.session ? `s=${encodeURIComponent(c.session)}` : `t=${encodeURIComponent(c.token)}`;

/** The same choice, for an endpoint that reads its credential from the body. */
export const credBody = (c: PortalCred): { token?: string; session?: string } =>
  c.session ? { session: c.session } : { token: c.token };

export interface PortalDocument {
  id: string;
  kind: "quotation" | "proforma" | "invoice";
  number: string;
  status: string;
  date: string;
  validUntil: string;
  subject: string;
  currency: string;
  taxType: string;
  referenceNo: string;
  paymentTerms: string;
  deliveryTerms: string;
  preparedBy: string;
  intro: string;
  footer: string;
  terms: string[];
  items: LineItem[];
  roundOff: boolean;
  advancePercent: number;
  payments: { date: string; amount: number; mode: string; reference: string }[];
}

export interface PortalData {
  valid: boolean;
  customer?: { code: string; company: string; contact: string; email: string; phone: string; gstin: string; state: string };
  company?: { name: string; tagline: string; website: string; phone: string; email: string; logo: string | null; accentColor: string };
  documents?: PortalDocument[];
  tickets?: PortalTicket[];
  /* Sent since the dashboard was built. Optional on purpose: absent
     means "we were not told", which the dashboard renders as an em dash
     rather than as a zero — see domain/portal/view.ts. */
  subscriptions?: ViewSubscription[];
  tenants?: ViewTenant[];
  renewals?: ViewSubscription[];
  licences?: number;
}

/** A support ticket, as the server's allowlist hands it over. */
export interface PortalTicket {
  id: string;
  reference: string;
  subject: string;
  body: string;
  category: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

const KIND_LABEL: Record<string, string> = {
  quotation: "Quotation",
  proforma: "Proforma invoice",
  invoice: "Invoice",
};

/* How each status reads to somebody outside the company. "Sent" is our word
   for it, not theirs — from their side it is waiting for them. */
const STATUS_LABEL: Record<string, string> = {
  sent: "Awaiting your response",
  accepted: "Accepted",
  rejected: "Declined",
  expired: "Expired",
  paid: "Paid",
  issued: "Issued",
  cancelled: "Cancelled",
};

export const statusTone = (status: string): "good" | "warn" | "bad" | "neutral" => {
  const s = String(status ?? "").toLowerCase();
  if (s === "accepted" || s === "paid") return "good";
  if (s === "sent") return "warn";
  if (s === "rejected" || s === "cancelled" || s === "expired") return "bad";
  return "neutral";
};

const readableDate = (value: string): string => {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

/**
 * How long a quotation has left, in the words somebody reading it uses.
 *
 * A date on its own makes the reader do arithmetic, and the whole purpose
 * of this page is to get an answer before the price lapses.
 */
export function daysLeft(validUntil: string, today: Date = new Date()): number | null {
  if (!validUntil) return null;
  const end = new Date(validUntil);
  if (Number.isNaN(end.getTime())) return null;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const to = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.round((to.getTime() - start.getTime()) / 86400000);
}

export function validityNote(validUntil: string, today: Date = new Date()): string {
  const days = daysLeft(validUntil, today);
  if (days === null) return "";
  if (days < 0) return "This price has lapsed — ask us for a fresh quotation.";
  if (days === 0) return "Today is the last day at this price.";
  if (days === 1) return "One day left at this price.";
  if (days <= 7) return `${days} days left at this price.`;
  return "";
}

/** Totals from the same module the PDF uses, so the figure on this page and
 *  the figure on the document they were emailed cannot disagree.
 *
 *  The seller's state is deliberately not sent to the portal. It decides
 *  CGST+SGST versus IGST, which changes how the tax is LABELLED and never what
 *  it comes to — and it is a fact about us, not about them. */
export function portalTotals(doc: PortalDocument, customerState: string) {
  return computeDocument(
    {
      items: doc.items,
      taxType: doc.taxType,
      billState: customerState,
      shipState: customerState,
      roundOff: doc.roundOff,
    } as never,
    customerState,
  );
}


/**
 * Support, from the customer's side.
 *
 * WHY THE FORM IS SHORT. Everything a support form usually asks — who you
 * are, which company, which account, how to reach you — we already know,
 * because the link they opened says so. Asking again would be asking them
 * to prove something they have already proved, and every extra field is
 * another reason to give up and send an email instead, which is exactly
 * the habit this replaces.
 *
 * So: what is wrong, what kind of thing it is, and the detail if they
 * want to give it. Three fields, one of them optional.
 */
function SupportCard({
  tickets, cred, onRaised,
}: {
  tickets: PortalTicket[];
  cred: PortalCred;
  onRaised: (t: PortalTicket) => void;
}) {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState<TicketCategory>("other");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [raised, setRaised] = useState<string | null>(null);

  const problem = draftProblem({ subject, body, category });

  const send = async () => {
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(fnPath("portal-ticket") + "?" + credQuery(cred), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, body, category }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out?.valid || !out?.ticket) {
        setError(out?.error || "We couldn't file that just now. Please try again.");
        return;
      }
      onRaised(out.ticket as PortalTicket);
      setRaised(out.ticket.reference);
      setSubject("");
      setBody("");
      setCategory("other");
      setOpen(false);
    } catch {
      /* A network failure, not a refusal. Saying "try again" is honest;
         saying "we couldn't file that" would suggest we looked at it. */
      setError("We couldn't reach us just now. Please check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Support">
      {raised ? (
        <p className="ok" style={{ marginTop: 0 }}>
          Raised as <strong>{raised}</strong>. We'll be in touch — quote that
          reference if you call.
        </p>
      ) : null}

      {tickets.length === 0 && !open ? (
        <p className="muted" style={{ marginTop: 0 }}>
          Something not working, or a question about your licences? Raise it
          here and it goes straight to our team with your account attached.
        </p>
      ) : null}

      {tickets.length > 0 ? (
        <div className="portal-list" style={{ marginTop: 0 }}>
          {tickets.map((t) => (
            <div key={t.id} className="portal-row">
              <div className="portal-row-main">
                <span className="portal-row-title">{t.subject}</span>
                <span className="muted">
                  {t.reference} &middot; {ticketCategoryWord(t.category)} &middot; raised {readableDate(t.createdAt)}
                  {t.resolvedAt ? ` · resolved ${readableDate(t.resolvedAt)}` : ""}
                </span>
              </div>
              <div className="portal-row-side">
                <Chip tone={ticketStatusTone(t.status)}>{ticketStatusWord(t.status)}</Chip>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {open ? (
        <div className="stack" style={{ marginTop: 14 }}>
          <Field label="What's the problem?">
            <Input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Two of our licences won't activate"
              autoFocus
            />
          </Field>
          <Field label="What is it about?">
            <select
              className="select"
              value={category}
              onChange={(e) => setCategory(e.target.value as TicketCategory)}
            >
              {TICKET_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </Field>
          <Field
            label="Anything else that would help?"
            hint="Optional — error messages, which users, when it started."
          >
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={4}
            />
          </Field>
          {error ? <p className="bad" style={{ margin: 0 }}>{error}</p> : null}
          <div className="row-tight">
            <Button onClick={send} disabled={busy || !!problem}>
              {busy ? "Sending…" : "Raise it"}
            </Button>
            <Button tone="quiet" onClick={() => { setOpen(false); setError(null); }}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div style={{ marginTop: tickets.length > 0 ? 14 : 10 }}>
          <Button onClick={() => { setOpen(true); setRaised(null); }}>
            Raise a support ticket
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * The payload, as the dashboard draws it.
 *
 * A NARROWING, not a transformation. Every figure comes from
 * dashboardView, which is tested; this function only renames fields to
 * the shapes the drawing component names.
 *
 * newSubscriptions and newLicences are NULL, always. The design shows
 * "↑ 2 new this quarter" and "↑ +15 this month" beneath two of the
 * figures, and nothing in this payload records when a subscription was
 * added or a seat count changed. The component draws nothing for null,
 * which is the honest rendering: an invented trend is worse than no
 * trend, because the customer cannot tell it is invented and will
 * repeat it to somebody.
 */
function toPortalView(data: PortalData | null): PortalView {
  /* The invoice amount comes from portalTotals — the SAME function the
     document view uses to print the total on the invoice itself, so the
     figure in the list and the figure on the document cannot disagree.
     A document whose total cannot be worked out sends null, which draws
     an em dash: ₹0.00 on an invoice is a number a customer will act on,
     and "we could not work it out" is not zero. */
  const state = data?.customer?.state ?? "";
  const amountOf = (doc: PortalDocument): number | null => {
    try {
      const t = portalTotals(doc, state);
      const n = Number(t?.grand);
      return Number.isFinite(n) ? n : null;
    } catch {
      return null;
    }
  };

  const v = dashboardView(data ?? {});
  const several = tenantCount(data ?? {}) > 1;

  return {
    companyName: data?.customer?.company ?? "",
    customerCode: data?.customer?.code ?? "",
    subscriptions: v.subscriptions.map((s) => ({
      id: s.id, product: s.product, logo: null, plan: s.plan,
      licences: s.licences, status: s.status, renewsOn: s.renewsOn,
    })),
    tenant: v.tenant
      ? {
          /* The tenant row has no friendly name of its own, so the
             domain stands in — it is what the customer recognises.
             When there is more than one, the card says so rather than
             showing the first as though it were the only one. */
          name: several
            ? `${v.tenant.primaryDomain} (+${tenantCount(data ?? {}) - 1} more)`
            : v.tenant.primaryDomain,
          tenantId: v.tenant.tenantId,
          primaryDomain: v.tenant.primaryDomain,
          /* Nothing records which domains were verified. An empty list
             draws nothing, rather than claiming any. */
          verifiedDomains: [],
          status: "",
        }
      : null,
    renewals: v.renewals.map((s) => ({
      id: s.id, product: s.product, logo: null,
      licences: s.licences, on: s.renewsOn,
    })),
    tickets: v.tickets.map((t) => ({
      id: t.id, reference: t.reference, subject: t.subject,
      status: t.status, category: "", createdAt: t.createdAt,
    })),
    invoices: (data?.documents ?? [])
      .filter((d) => d.kind === "invoice")
      .map((d) => ({
        id: d.id, number: d.number, amount: amountOf(d),
        currency: d.currency || "INR", status: d.status ?? "",
      })),
    newSubscriptions: null,
    newLicences: null,
  };
}

export function CustomerPortal({
  token = readPortalToken(window.location),
  /* The session of somebody who signed in. Read from storage by
     default so a returning customer lands straight in their account;
     see src/domain/portal/session.ts for why it is never in the URL. */
  session = readSession()?.token ?? "",
  onSignedOut,
}: { token?: string; session?: string; onSignedOut?: () => void } = {}) {
  const [state, setState] = useState<"loading" | "invalid" | "ready" | "failed">("loading");
  const [data, setData] = useState<PortalData | null>(null);
  const [openId, setOpenId] = useState("");
  const [page, setPage] = useState<PortalPage>("dashboard");

  /* Built once and passed down, rather than each child deciding again
     which of the two credentials to use. See PortalCred above. */
  const cred = useMemo<PortalCred>(() => ({ token, session }), [token, session]);

  const load = useCallback(async () => {
    /* A token that is not even the right shape is answered here rather than
       sent to the server. Nothing is gained by asking, and a truncated link
       gets the same honest answer a revoked one does. */
    if (!token && !session) { setState("invalid"); return; }
    try {
      /* The session is the stronger claim when both are to hand — see
         netlify/lib/portalCaller.mjs. Sent as `s`, never in the path. */
      const query = session
        ? "?s=" + encodeURIComponent(session)
        : "?t=" + encodeURIComponent(token);
      const res = await fetch(fnPath("portal") + query);
      const body = (await res.json()) as PortalData & { signedOut?: boolean };
      if (!body.valid) {
        /* A SESSION THAT ENDED IS NOT A DEAD LINK. The customer needs a
           password box, not "ask us for a fresh link" — so the stale
           session is thrown away and the page hands back to the caller,
           which shows the sign-in form. */
        if (body.signedOut) {
          clearSession();
          onSignedOut?.();
          return;
        }
        setState("invalid");
        return;
      }
      setData(body);
      setState("ready");
    } catch {
      setState("failed");
    }
  }, [token, session, onSignedOut]);

  useEffect(() => { void load(); }, [load]);

  if (state === "loading") {
    return (
      <Frame>
        <Card title="One moment">
          <p className="muted" style={{ margin: 0 }}>Fetching your documents…</p>
        </Card>
      </Frame>
    );
  }

  if (state === "failed") {
    return (
      <Frame>
        <Card title="We couldn't load this just now">
          <div className="stack">
            <p style={{ margin: 0 }}>Something went wrong at our end, not yours.</p>
            <div>
              <Button tone="primary" onClick={() => { setState("loading"); void load(); }}>Try again</Button>
            </div>
          </div>
        </Card>
      </Frame>
    );
  }

  /* ONE MESSAGE for every reason a link does not work — expired, withdrawn,
     mistyped, never existed. Not to be coy: what to do about it is genuinely
     the same in all four cases, and a page that distinguishes them lets
     somebody working through guesses learn which ones were real. */
  if (state === "invalid") {
    return (
      <Frame>
        <Card title="This link isn't active">
          <div className="stack">
            <p style={{ margin: 0 }}>
              Links expire after a while, and can be withdrawn. This one is no longer working.
            </p>
            <p className="muted" style={{ margin: 0 }}>
              Reply to the email it came in and ask for a fresh one — it takes a moment to send.
            </p>
          </div>
        </Card>
      </Frame>
    );
  }

  const open = data?.documents?.find((d) => d.id === openId) ?? null;

  /* An open document takes the whole page, whatever the navigation says.
     Somebody who clicked a quotation wants the quotation, and leaving
     the sidebar's selection behind it would make Back ambiguous. */
  if (open) {
    return (
      <Frame company={data?.company}>
        <DocumentView
          doc={open}
          customerState={data?.customer?.state ?? ""}
          cred={cred}
          onBack={() => setOpenId("")}
          onAnswered={() => { setOpenId(""); void load(); }}
        />
      </Frame>
    );
  }

  /* THE DASHBOARD IS THE LANDING PAGE, to the supplied design. The
     document list is still the whole of every other page: it is what
     the portal was built to do, it handles opening, downloading and
     answering a quotation, and replacing it with panels that only
     display would have lost all three. */
  return (
    <PortalDashboard
      /* Only a signed-in customer can sign out; a link holder has
         nothing to end. The local state goes first so the button
         responds with no connection, and the server is told after. */
      onSignOut={session ? () => {
        void fetch(fnPath("customer-login"), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "signout", session }),
        }).catch(() => {});
        clearSession();
        onSignedOut?.();
      } : undefined}
      view={toPortalView(data)}
      logo={data?.company?.logo ?? null}
      page={page}
      onNavigate={setPage}
      onAction={(a) => {
        if (a === "create-ticket") setPage("tickets");
        else if (a === "view-invoices") setPage("invoices");
        else setPage("documents");
      }}
    >
      {page === "dashboard" ? null
        : page === "products" ? <PortalProducts cred={cred} />
          : <DocumentList data={data} onOpen={setOpenId} cred={cred} />}
    </PortalDashboard>
  );
}

/* ── the list ───────────────────────────────────────────────────────── */

/**
 * One document in the customer's list.
 *
 * AT MODULE SCOPE. Declared inside DocumentList it was a new function on
 * every render, and React tells components apart by that function, so
 * every row in the list was destroyed and rebuilt whenever anything on the
 * page changed. The keys were doing nothing: a key only matches a row to
 * the row it was before WITHIN the same component type, and the type was
 * never the same twice.
 *
 * Nothing was lost — a row is a button that navigates — but a customer on
 * a slow phone was paying to rebuild their whole document history on each
 * redraw, and the row that had keyboard focus stopped being that row.
 */
function Row({
  doc, customerState, onOpen, cred,
}: {
  doc: PortalDocument;
  customerState: string;
  onOpen: (id: string) => void;
  /** How to prove who we are, so the row can fetch its file. */
  cred: PortalCred;
}) {
  const note = doc.kind === "quotation" && doc.status.toLowerCase() === "sent"
    ? validityNote(doc.validUntil)
    : "";
  /* ── A ROW IS NOW TWO CONTROLS, NOT ONE ─────────────────────────────
     It used to be a single <button>: the whole row opened the document.
     A download button had to go somewhere, and a <button> inside a
     <button> is invalid HTML — browsers repair it by moving the inner
     one out, and the click handlers end up on the wrong elements.

     So the row is a plain element holding two real buttons: the body,
     which opens, and the download, which does not. The row keeps its
     own class, so every style and the motion rule that names
     .portal-row still apply to it. */
  return (
    <div className="portal-row">
      <button type="button" className="portal-row-open" onClick={() => onOpen(doc.id)}>
        <span className="portal-row-main">
          <span className="portal-row-title">
            {KIND_LABEL[doc.kind] ?? doc.kind} {doc.number}
          </span>
          <span className="muted">{doc.subject || readableDate(doc.date)}</span>
          {note ? <span className="portal-urgent">{note}</span> : null}
        </span>
        <span className="portal-row-side">
          <span className="portal-row-amount num">
            {money(portalTotals(doc, customerState).grand, doc.currency)}
          </span>
          <Chip tone={statusTone(doc.status)}>
            {STATUS_LABEL[doc.status.toLowerCase()] ?? doc.status}
          </Chip>
        </span>
      </button>
      <RowDownload doc={doc} cred={cred} />
    </div>
  );
}

function DocumentList({ data, onOpen, cred }: {
  data: PortalData | null;
  onOpen: (id: string) => void;
  cred: PortalCred;
}) {
  /* Held here, not read straight off `data`, so a ticket just raised
     appears in the list without refetching the whole page. The server's
     copy is the truth; this is the same row it just handed back. */
  const [raisedHere, setRaisedHere] = useState<PortalTicket[]>([]);
  const tickets = [...raisedHere, ...(data?.tickets ?? [])];
  const openTickets = tickets.filter(ticketIsOpen).length;
  const onRaised = (t: PortalTicket) => setRaisedHere((cur) => [t, ...cur]);

  const documents = data?.documents ?? [];
  const customerState = data?.customer?.state ?? "";
  const waiting = documents.filter((d) => d.kind === "quotation" && d.status.toLowerCase() === "sent");

  /* WHAT THEY OWE, worked out here rather than asked for: the server sends
     what was paid against each document, and a customer looking at four
     invoices should not have to add them up. Proformas count — an unpaid
     proforma is the thing holding an order up. */
  const owed = documents
    .filter((d) => d.kind !== "quotation")
    .map((d) => {
      const total = portalTotals(d, customerState).grand;
      const paid = d.payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      return { currency: d.currency, due: Math.max(0, total - paid), status: d.status.toLowerCase() };
    })
    .filter((d) => d.due > 0.5 && d.status !== "cancelled" && d.status !== "paid");

  const dueByCurrency = owed.reduce<Record<string, number>>((acc, d) => {
    acc[d.currency] = (acc[d.currency] ?? 0) + d.due;
    return acc;
  }, {});

  const rest = documents.filter((d) => !waiting.includes(d));

  return (
    <div className="stack">
      <Card title={data?.customer?.company || "Your documents"}>
        <p className="muted" style={{ marginTop: 0 }}>
          Everything we've sent you, in one place.
          {data?.customer?.code ? ` Your account number is ${data.customer.code}.` : ""}
        </p>

        {/* THE TWO QUESTIONS SOMEBODY OPENS THIS PAGE WITH, answered before
            they have scrolled: is anything waiting on me, and what do I
            owe. */}
        <div className="portal-tiles">
          <div className="portal-tile">
            <span className="portal-tile-value">
              {waiting.length === 0 ? "Nothing" : waiting.length}
            </span>
            <span className="muted">
              {waiting.length === 0
                ? "waiting on you right now"
                : waiting.length === 1 ? "quotation waiting for you" : "quotations waiting for you"}
            </span>
          </div>
          <div className="portal-tile">
            <span className="portal-tile-value num">
              {Object.keys(dueByCurrency).length === 0
                ? "Nothing"
                : Object.entries(dueByCurrency).map(([c, v]) => money(v, c)).join(" + ")}
            </span>
            <span className="muted">outstanding with us</span>
          </div>
          {/* Only when there is one. A permanent "0 open tickets" tile
              teaches the eye to skip that corner of the page, which is
              the corner that matters on the day there IS one. */}
          {openTickets > 0 ? (
            <div className="portal-tile">
              <span className="portal-tile-value">{openTickets}</span>
              <span className="muted">
                {openTickets === 1 ? "support ticket open" : "support tickets open"}
              </span>
            </div>
          ) : null}
        </div>
      </Card>

      {documents.length === 0 ? (
        <Card title="Documents">
          <Empty
            title="Nothing here yet"
            body="When we send you a quotation or an invoice, it will appear here."
          />
        </Card>
      ) : null}

      {/* SPLIT, not filtered. A tab somebody has to find is a tab nobody
          presses; what needs an answer belongs at the top of the page. */}
      {waiting.length > 0 ? (
        <Card title="Waiting for your response" padded={false}>
          <div className="portal-list">
            {waiting.map((doc) => <Row key={doc.id} doc={doc} customerState={customerState} onOpen={onOpen} cred={cred} />)}
          </div>
        </Card>
      ) : null}

      {rest.length > 0 ? (
        <Card title={waiting.length > 0 ? "Everything else" : "Documents"} padded={false}>
          <div className="portal-list">
            {rest.map((doc) => <Row key={doc.id} doc={doc} customerState={customerState} onOpen={onOpen} cred={cred} />)}
          </div>
        </Card>
      ) : null}

      {/* Below the documents, because somebody opening this link is
          usually here to read one. Support is what they do next when the
          document did not answer it. */}
      <SupportCard tickets={tickets} cred={cred} onRaised={onRaised} />
    </div>
  );
}

/* ── the document itself ────────────────────────────────────────────── */

/**
 * Download the PDF — the one the salesperson sent, not a print of this
 * page.
 *
 * BUILT HERE, FROM THE SAME RENDERER THE CRM USES, so the customer's copy
 * and the company's copy cannot disagree about a figure, a rounding rule or
 * a line of terms. What this page was given is not enough to draw it: a
 * printed document carries the letterhead, the registration numbers, the
 * signature block and the bank details, none of which are on the page. So
 * it is fetched per document, on this button — see
 * netlify/functions/portal-document.mjs, which is a second allowlist.
 */
/**
 * Fetching a document and turning it into a saved PDF.
 *
 * ── WHY IT IS A HOOK AND NOT JUST THE BUTTON ─────────────────────────
 *
 * A customer can now download from two places: the row in their list,
 * which is where somebody who came to fetch an invoice looks first, and
 * the open document, which is where somebody who came to read one ends
 * up. Both must produce THE SAME FILE. Two copies of this would be two
 * chances for one of them to forget the Arabic font, or the settings, or
 * the allowlist check — and a customer's copy that disagrees with the
 * company's is the thing this whole path exists to prevent.
 */
function usePdfDownload(doc: PortalDocument, cred: PortalCred) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const download = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `${fnPath("portal-document")}?${credQuery(cred)}`
        + `&id=${encodeURIComponent(doc.id)}&kind=${encodeURIComponent(doc.kind)}`,
      );
      const body = await res.json() as {
        ok?: boolean;
        doc?: SalesDocument;
        settings?: Record<string, unknown>;
      };
      if (!res.ok || !body.ok || !body.doc || !body.settings) {
        setError("We couldn't prepare that file. Ask us for a fresh link and try again.");
        return;
      }
      /* THE CUSTOMER'S OWN COPY MUST MATCH THE ONE THEY WERE SENT. If
         the document was raised in Arabic, the file they fetch from the
         portal is in Arabic too — a different document under the same
         number is worse than no portal. Saving a file needs no popup, so
         this await costs nothing but the fetch. */
      const arabicFont = body.doc.arabic === true ? await loadArabicFont() : null;
      const { totals, model } = documentModelFor(body.doc, body.settings, doc.kind);
      downloadPdf({ model, rows: totals.rows, images: DOC_IMAGES, arabicFont });
    } catch {
      setError("We couldn't reach our system. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, download };
}

/** The full-width button on an open document. */
function DownloadButton({ doc, cred }: { doc: PortalDocument; cred: PortalCred }) {
  const { busy, error, download } = usePdfDownload(doc, cred);
  return (
    <>
      <Button tone="primary" loading={busy} loadingLabel="Preparing…" disabled={busy} onClick={() => void download()}>
        Download PDF
      </Button>
      {error ? <div className="notice notice-bad"><span>{error}</span></div> : null}
    </>
  );
}

/**
 * The same download, on the row itself.
 *
 * A customer who opened their account to fetch last month's invoice had
 * to know that a row was clickable, click it, read a document they did
 * not come to read, and find the button at the bottom. The file they
 * wanted was two screens from the list it was listed on.
 *
 * STOPS THE CLICK FROM REACHING THE ROW. The row opens the document;
 * this button is inside it and must not do both.
 */
function RowDownload({ doc, cred }: { doc: PortalDocument; cred: PortalCred }) {
  const { busy, error, download } = usePdfDownload(doc, cred);
  return (
    <button
      type="button"
      className="portal-row-get"
      disabled={busy}
      /* The label says which document, because a screen reader on this
         list would otherwise hear "Download" a dozen times with nothing
         to tell them apart. */
      aria-label={`Download ${KIND_LABEL[doc.kind] ?? doc.kind} ${doc.number}`}
      title={error || "Download PDF"}
      onClick={(e) => { e.stopPropagation(); void download(); }}
    >
      {busy ? "…" : error ? "Retry" : "Download"}
    </button>
  );
}

/* ── one document ───────────────────────────────────────────────────── */

function DocumentView({
  doc, customerState, cred, onBack, onAnswered,
}: {
  doc: PortalDocument;
  customerState: string;
  cred: PortalCred;
  onBack: () => void;
  onAnswered: () => void;
}) {
  const totals = useMemo(() => portalTotals(doc, customerState), [doc, customerState]);
  const paid = doc.payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const canAnswer = doc.kind === "quotation" && doc.status.toLowerCase() === "sent";

  const note = canAnswer ? validityNote(doc.validUntil) : "";

  return (
    <div className="stack">
      <div className="row-tight no-print wrap">
        <Button onClick={onBack}>← All documents</Button>
        {/* The document, as a file they can keep or forward. */}
        <DownloadButton doc={doc} cred={cred} />
        {/* SAVE A COPY, without us having to build one. The browser's own
            print-to-PDF produces a clean page from the print stylesheet,
            which is what somebody forwarding this to their accounts
            department actually needs — and it carries exactly what is on
            screen, so it cannot disagree with the figures above. */}
        <Button onClick={() => window.print()}>Print this page</Button>
      </div>

      <Card
        title={`${KIND_LABEL[doc.kind] ?? doc.kind} ${doc.number}`}
        actions={<Chip tone={statusTone(doc.status)}>{STATUS_LABEL[doc.status.toLowerCase()] ?? doc.status}</Chip>}
      >
        <div className="stack">
          {note ? <div className="notice notice-warn"><span>{note}</span></div> : null}
          <div className="portal-meta">
            {doc.date ? <div><span className="muted">Dated</span><div>{readableDate(doc.date)}</div></div> : null}
            {doc.validUntil ? <div><span className="muted">Valid until</span><div>{readableDate(doc.validUntil)}</div></div> : null}
            {doc.referenceNo ? <div><span className="muted">Your reference</span><div>{doc.referenceNo}</div></div> : null}
            {doc.preparedBy ? <div><span className="muted">Prepared by</span><div>{doc.preparedBy}</div></div> : null}
          </div>
          {doc.subject ? <p style={{ margin: 0, fontWeight: 600 }}>{doc.subject}</p> : null}
          {doc.intro ? <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{doc.intro}</p> : null}
        </div>
      </Card>

      <Card title="What's on it" padded={false}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Qty</th>
                <th className="num">Rate</th>
                <th className="num">Tax</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {totals.rows.map((row, i) => {
                const item = doc.items[i];
                return (
                  <tr key={item?.id ?? i}>
                    <td>
                      <div>{item?.desc || "—"}</div>
                      {item?.subDesc ? <div className="muted">{item.subDesc}</div> : null}
                      {item?.sku ? <div className="muted">{item.sku}</div> : null}
                    </td>
                    <td className="num">
                      {Number(item?.qty) || 0}{item?.unit ? ` ${item.unit}` : ""}
                    </td>
                    <td className="num">{money(item?.rate, doc.currency)}</td>
                    <td className="num">{Number(item?.gst) || 0}%</td>
                    <td className="num">{money(row.total, doc.currency)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="portal-totals">
          <TotalRow label="Subtotal" value={money(totals.taxable, doc.currency)} />
          {totals.discount > 0 ? <TotalRow label="Discount" value={`− ${money(totals.discount, doc.currency)}`} /> : null}
          {totals.taxTotal > 0 ? <TotalRow label="Tax" value={money(totals.taxTotal, doc.currency)} /> : null}
          <TotalRow label="Total" value={money(totals.grand, doc.currency)} strong />
          {paid > 0 ? (
            <>
              <TotalRow label="Received" value={`− ${money(paid, doc.currency)}`} />
              <TotalRow label="Balance" value={money(Math.max(0, totals.grand - paid), doc.currency)} strong />
            </>
          ) : null}
        </div>
      </Card>

      {doc.payments.length > 0 ? (
        <Card title="Payments we've received">
          <div className="stack">
            {doc.payments.map((p, i) => (
              <div key={i} className="portal-payment">
                <span>
                  {readableDate(p.date)}
                  {p.mode ? ` · ${p.mode}` : ""}
                  {p.reference ? ` · ${p.reference}` : ""}
                </span>
                <span className="num">{money(p.amount, doc.currency)}</span>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {doc.terms.length > 0 || doc.paymentTerms || doc.deliveryTerms ? (
        <Card title="Terms">
          <div className="stack">
            {doc.paymentTerms ? <div><span className="muted">Payment</span><div>{doc.paymentTerms}</div></div> : null}
            {doc.deliveryTerms ? <div><span className="muted">Delivery</span><div>{doc.deliveryTerms}</div></div> : null}
            {doc.terms.length > 0 ? (
              <ul className="portal-terms">
                {doc.terms.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            ) : null}
          </div>
        </Card>
      ) : null}

      {doc.footer ? (
        <Card title="Notes">
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{doc.footer}</p>
        </Card>
      ) : null}

      {canAnswer ? <RespondCard doc={doc} cred={cred} onAnswered={onAnswered} /> : null}
    </div>
  );
}

function TotalRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="portal-total-row" style={strong ? { fontWeight: 700 } : undefined}>
      <span>{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}

/* ── accepting or declining ─────────────────────────────────────────── */

function RespondCard({ doc, cred, onAnswered }: { doc: PortalDocument; cred: PortalCred; onAnswered: () => void }) {
  const [answer, setAnswer] = useState<"" | "accept" | "decline">("");
  /* WHAT HAPPENED, said out loud. The first version sent the answer and
     bounced straight back to the list, where the only evidence was a chip
     that had changed colour — so people pressed Accept twice, and then
     emailed to ask whether it had gone through. */
  const [done, setDone] = useState<"" | "accept" | "decline">("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const send = async () => {
    if (!answer || sending) return;
    setSending(true);
    setError("");
    try {
      const res = await fetch(fnPath("portal-respond"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...credBody(cred), documentId: doc.id, answer, signedBy: name.trim(), note: note.trim() }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body?.error || "We couldn't record that. Please try again.");
        return;
      }
      setDone(answer);
    } catch {
      setError("We couldn't reach our system. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  };

  if (done) {
    return (
      <Card title={done === "accept" ? "Thank you — that's recorded" : "Thank you for letting us know"}>
        <div className="stack">
          <p style={{ margin: 0 }}>
            {done === "accept"
              ? `We have your acceptance of ${doc.number}${name.trim() ? `, from ${name.trim()}` : ""}. Nothing further is needed from you — we will be in touch with the next step.`
              : `We have recorded that ${doc.number} is declined. Nothing further will happen on it, and we will not chase you about it.`}
          </p>
          <p className="muted" style={{ margin: 0 }}>
            It is on your account with us already, with the name and the date — the person looking after
            you can see it without you telling them.
          </p>
          <div className="row-tight no-print">
            <Button tone="primary" onClick={onAnswered}>Back to your documents</Button>
            <Button onClick={() => window.print()}>Print this page</Button>
          </div>
        </div>
      </Card>
    );
  }

  if (!answer) {
    return (
      <Card title="Your response">
        <div className="stack">
          <p style={{ margin: 0 }}>
            If this is right, accepting it here tells us to go ahead. If it isn't,
            declining lets us know rather than leaving it open.
          </p>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <Button tone="primary" onClick={() => setAnswer("accept")}>Accept this quotation</Button>
            <Button onClick={() => setAnswer("decline")}>Decline</Button>
          </div>
        </div>
      </Card>
    );
  }

  /* A CONFIRM STEP, not a one-click accept. This is a commercial commitment,
     and the link may have been forwarded to somebody reading it out of
     interest — a stray tap must not order forty licences. */
  return (
    <Card title={answer === "accept" ? "Accept this quotation" : "Decline this quotation"}>
      <div className="stack">
        <p style={{ margin: 0 }}>
          {answer === "accept"
            ? `You're accepting ${doc.number}. We'll take this as your approval to proceed.`
            : `You're declining ${doc.number}. Nothing further will happen on it.`}
        </p>
        <Field label="Your name" hint="So we know who to thank — and who approved it.">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ravi Menon" />
        </Field>
        <Field label={answer === "accept" ? "Anything to add?" : "What's the reason?"} hint="Optional, but it helps.">
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error ? <p className="bad" style={{ margin: 0 }}>{error}</p> : null}
        <div className="row">
          <Button
            tone={answer === "accept" ? "primary" : "danger"}
            loading={sending}
            loadingLabel="Recording…"
            onClick={() => void send()}
          >
            {answer === "accept" ? "Confirm — accept" : "Confirm — decline"}
          </Button>
          <Button onClick={() => setAnswer("")} disabled={sending}>Back</Button>
        </div>
      </div>
    </Card>
  );
}

/* ── chrome ─────────────────────────────────────────────────────────── */

function Frame({ company, children }: { company?: PortalData["company"]; children: ReactNode }) {
  /* THE TAB SAYS WHOSE DOCUMENTS THESE ARE. A customer with eleven tabs
     open and one reading "Vite + React" closes the wrong one. */
  useEffect(() => {
    if (!company?.name) return;
    const was = document.title;
    document.title = `${company.name} — your documents`;
    return () => { document.title = was; };
  }, [company?.name]);

  /* The company's own colour, from the same setting the PDF is printed in,
     so the page a customer lands on looks like the document they were
     emailed rather than like software. Scoped to this element: nothing
     here may restyle the CRM, which shares the stylesheet. */
  const brand = company?.accentColor && /^#[0-9a-f]{3,8}$/i.test(company.accentColor)
    ? ({ "--accent": company.accentColor } as React.CSSProperties)
    : undefined;

  return (
    <main className="public-form" style={brand}>
      <div className="public-panel">
        <header className="public-head">
          {company?.logo ? <img src={company.logo} alt="" className="public-logo" /> : null}
          <div>
            <div className="public-company">{company?.name || "Your documents"}</div>
            {company?.tagline ? <div className="muted">{company.tagline}</div> : null}
          </div>
        </header>
        {children}

        {/* A PAGE ASKING SOMEBODY TO APPROVE A PURCHASE, with no way to ask
            a question about it, is the shape of the thing they have been
            trained to be suspicious of. The switchboard and the company
            mailbox — both printed on the document they already have. */}
        {company?.name ? (
          <footer className="portal-foot">
            <div className="strong">Any questions about this?</div>
            <div className="portal-foot-links">
              {company.phone ? <a href={`tel:${company.phone.replace(/[^\d+]/g, "")}`}>{company.phone}</a> : null}
              {company.email ? <a href={`mailto:${company.email}`}>{company.email}</a> : null}
              {company.website ? (
                <a href={/^https?:\/\//i.test(company.website) ? company.website : `https://${company.website}`}
                   target="_blank" rel="noopener noreferrer">{company.website}</a>
              ) : null}
            </div>
            <div className="muted">
              This page is for {company.name}'s customers. The link is private — treat it like a password.
            </div>
          </footer>
        ) : null}
      </div>
    </main>
  );
}
