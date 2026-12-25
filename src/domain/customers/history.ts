import { moneyList } from "../currency/format";
import type { CustomerProfile } from "./profile";

/**
 * Everything that has happened to a customer, in one list, newest first.
 *
 * ── WHY IT IS DERIVED AND NOT LOGGED ─────────────────────────────────
 *
 * There is an `activities` table. It is READ by data/customer360.ts and
 * written by nothing at all — no screen, no function, no job — so the
 * account's Activity section, which renders only when `activities.length
 * > 0`, has never once appeared. "Activity 0" beside a customer with
 * eleven documents and four payments is not an empty history; it is a
 * history nobody ever recorded.
 *
 * The fix is not to start writing that table. Writing it would capture
 * what happens from the day it ships and leave every existing customer
 * exactly as blank as they are now — which is the whole problem, since
 * what somebody wants from an account panel is what happened BEFORE
 * today. Everything here already happened and is already stored: a
 * quotation knows the day it was raised, a bill knows the day it was
 * billed, a payment knows the day it arrived. The history is a reading of
 * those facts, so it is complete the moment it is switched on and cannot
 * drift from them later.
 *
 * A logged timeline would still be worth having for the things no record
 * implies — a phone call, a meeting, somebody's note of what was agreed.
 * Those arrive through `activities` when something finally writes it, and
 * this folds them in as one more source rather than replacing them.
 *
 * ── PURE ─────────────────────────────────────────────────────────────
 *
 * No clock and no fetching: the caller passes what it loaded. A timeline
 * that sorts by "now" cannot be tested, and this is the function that
 * decides what the account panel claims about a customer's past.
 */

export type HistoryKind =
  | "quotation" | "proforma" | "invoice" | "payment" | "advance"
  | "renewal" | "note" | "message" | "email" | "activity" | "stage";

export interface HistoryEvent {
  id: string;
  kind: HistoryKind;
  /** ISO day, or an ISO timestamp where one is known. Empty is not
   *  allowed through — see `dated` below. */
  at: string;
  /** "Invoice TZ/INV/2627/0042 raised". One line, no wrapping. */
  title: string;
  /** The money, the product, who sent it — whatever the line needs under
   *  it. Empty where there is nothing to add. */
  detail: string;
  /** Which way a message went. Set on `kind: "message"` and `"email"`. */
  direction?: "in" | "out";
  /** Lets a row open the thing it describes, where there is one. */
  ref?: { kind: "document" | "bill"; id: string };
}

/** A message as the account panel has it. Narrower than the stored row on
 *  purpose: this function has no business knowing a phone number. */
export interface HistoryMessage {
  id: string;
  direction: "in" | "out";
  at: string;
  body: string;
  template: string;
  status: string;
  documentName: string;
}

/**
 * One email, from the salesperson's own mailbox.
 *
 * Read live rather than from a log — netlify/lib/customerThreads.mjs says
 * why. A preview only: the body never leaves the server, because shipping
 * whole message bodies to the browser for a list nobody has opened is a
 * lot of private mail in a lot of places.
 */
export interface HistoryEmail {
  id: string;
  direction: "in" | "out";
  at: string;
  subject: string;
  preview: string;
  hasAttachments: boolean;
}

const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

/**
 * The day something happened, or "" if it cannot be told.
 *
 * AN UNDATED EVENT IS DROPPED, not shown at the top or the bottom. A row
 * that sorts to "newest" because its date is missing says the most recent
 * thing on this account is something that happened at an unknown time,
 * which is worse than not mentioning it: the panel's whole claim is that
 * it is in order.
 */
const dated = (v: unknown): string => {
  const s = text(v).trim();
  if (!s) return "";
  /* An ISO day or timestamp. Anything else is not something to sort by. */
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s : "";
};

/**
 * The money on a row.
 *
 * USES THE SAME FORMATTER AS THE REST OF THE CRM, because a document's
 * amount arrives on this list already formatted by it. Hand-rolling a
 * second one put "₹1,23,900" and "INR 91,45,000" in the same column, four
 * rows apart, as though they were different kinds of money.
 *
 * Zero returns nothing rather than "₹0": a row whose amount is zero is one
 * with no amount worth printing, not one worth a figure.
 */
const money = (amount: unknown, currency: unknown): string => {
  const n = Number(amount);
  if (!Number.isFinite(n) || n === 0) return "";
  return moneyList(Math.abs(n), text(currency) || "INR");
};

/**
 * Build the timeline.
 *
 * `messages` is passed in rather than read from the profile because the
 * conversation lives in a different table and is loaded separately — the
 * account panel should draw the rest of the history immediately rather
 * than wait for WhatsApp.
 */
export function customerHistory(
  profile: Pick<CustomerProfile, "documents" | "statement" | "advances" | "renewals" | "notes" | "activities">,
  messages: readonly HistoryMessage[] = [],
  emails: readonly HistoryEmail[] = [],
): HistoryEvent[] {
  const out: HistoryEvent[] = [];

  /* ── the paperwork ───────────────────────────────────────────────── */
  for (const d of profile.documents ?? []) {
    const at = dated(d.date);
    if (!at) continue;
    const kind: HistoryKind =
      d.source === "invoice" ? "invoice" : d.source === "proforma" ? "proforma" : "quotation";
    out.push({
      id: `doc:${d.id}`,
      kind,
      at,
      /* `kind` on the row is already what the document calls itself to a
         person — "Quotation", "Tax invoice" — so it is used rather than
         the source enum, which is for code. */
      title: `${d.kind} ${d.number || "(no number)"}`,
      /* `amount` arrives ALREADY FORMATTED, with its symbol and its Indian
         grouping. Running it through a formatter again would turn
         "₹1,18,000" into NaN. */
      detail: [text(d.status), text(d.amount)].filter(Boolean).join(" · "),
      ref: { kind: "document", id: d.id },
    });
  }

  /* ── the money ───────────────────────────────────────────────────── */
  for (const row of profile.statement?.rows ?? []) {
    const at = dated(row.on);
    if (!at) continue;
    /* INVOICE ROWS ARE ALREADY ABOVE where the invoice is a CRM document.
       An uploaded bill is not, so those are the ones worth adding — and a
       payment is never a document, so every payment belongs here. */
    if (row.kind === "payment") {
      out.push({
        id: `pay:${row.id}`,
        kind: "payment",
        at,
        title: row.label || "Payment received",
        detail: money(row.change, row.currency),
      });
    } else if (row.kind === "invoice" && row.billId) {
      out.push({
        id: `bill:${row.id}`,
        kind: "invoice",
        at,
        title: `Invoice ${row.invoiceNo || "(no number)"} raised`,
        detail: [money(row.change, row.currency), row.writtenOff ? "written off" : ""]
          .filter(Boolean).join(" · "),
        ref: { kind: "bill", id: row.billId },
      });
    }
  }

  /* ── money held against no invoice ───────────────────────────────── */
  for (const a of profile.advances ?? []) {
    const at = dated(a.receivedOn);
    if (!at) continue;
    out.push({
      id: `adv:${a.id}`,
      kind: "advance",
      at,
      title: `Advance received${a.number ? ` · ${a.number}` : ""}`,
      detail: [money(a.amount, a.currency), text(a.method)].filter(Boolean).join(" · "),
    });
  }

  /* ── what they hold, and when it runs out ────────────────────────── */
  for (const r of profile.renewals ?? []) {
    const at = dated(r.expiryDate);
    if (!at) continue;
    out.push({
      id: `ren:${r.id}`,
      kind: "renewal",
      at,
      title: `${r.product} renews`,
      detail: [r.vendor, r.seats ? `${r.seats} seats` : ""].filter(Boolean).join(" · "),
    });
  }

  /* ── what somebody wrote down ────────────────────────────────────── */
  for (const n of profile.notes ?? []) {
    /* A note's time is EPOCH MILLISECONDS, not an ISO string like
       everything else here. Passing it to `dated` unconverted would fail
       the ISO test and drop every note silently — which is exactly the
       sort of quiet omission this panel exists to stop. */
    const at = Number.isFinite(Number(n.ts)) && Number(n.ts) > 0
      ? new Date(Number(n.ts)).toISOString()
      : "";
    if (!at) continue;
    out.push({
      id: `note:${n.id}`,
      kind: "note",
      at,
      title: n.type ? `Note · ${n.type}` : "Note",
      detail: [text(n.text), n.user ? `by ${n.user}` : ""].filter(Boolean).join(" · "),
    });
  }

  /* ── calls, emails and meetings, once anything writes them ───────── */
  for (const a of profile.activities ?? []) {
    const at = dated(a.at);
    if (!at) continue;
    out.push({
      id: `act:${a.id}`,
      kind: "activity",
      at,
      title: text(a.kind) || "Activity",
      detail: [text(a.summary), a.by ? `by ${a.by}` : ""].filter(Boolean).join(" · "),
    });
  }

  /* ── the conversation ────────────────────────────────────────────── */
  for (const m of messages) {
    const at = dated(m.at);
    if (!at) continue;
    out.push({
      id: `msg:${m.id}`,
      kind: "message",
      at,
      direction: m.direction,
      title: m.direction === "in" ? "They messaged on WhatsApp" : "We messaged on WhatsApp",
      /* The body as it was sent. A failed send says so, because "we
         messaged them" about a message Meta rejected is a lie the panel
         would be telling on every open. */
      detail: [m.body, m.documentName, m.status === "failed" ? "not delivered" : ""]
        .filter(Boolean).join(" · "),
    });
  }

  /* ── the email ───────────────────────────────────────────────────── */
  for (const e of emails) {
    const at = dated(e.at);
    if (!at) continue;
    out.push({
      id: `mail:${e.id}`,
      kind: "email",
      at,
      direction: e.direction,
      /* THE SUBJECT IS THE TITLE, not "we emailed them". On an account with
         forty emails, forty identical titles is a list nobody can read; the
         subject is the only part that says which email this was. */
      title: e.subject || "(no subject)",
      detail: [
        e.direction === "in" ? "They emailed" : "We emailed",
        e.preview,
        e.hasAttachments ? "with an attachment" : "",
      ].filter(Boolean).join(" · "),
    });
  }

  /* Newest first, and STABLE within a day: two things on the same date
     keep the order their sources gave them rather than shuffling between
     renders, which on a list somebody is reading is just noise. */
  return out
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.at === b.e.at ? a.i - b.i : a.e.at < b.e.at ? 1 : -1))
    .map(({ e }) => e);
}
