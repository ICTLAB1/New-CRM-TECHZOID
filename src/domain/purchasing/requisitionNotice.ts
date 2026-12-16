import type { Requisition } from "./requisition";
import { requisitionForVendor } from "./requisition";

/**
 * What a vendor is actually sent.
 *
 * ── THE SHAPE THIS TOOK, AND WHY ─────────────────────────────────────
 *
 * The first attempt was a Request for Quotation on the company
 * letterhead, a PDF, like a purchase order. REJECTED: "not like this".
 * What was asked for is a requisition that reaches every vendor as an
 * EMAIL AND A WHATSAPP, asking for their best price.
 *
 * That is a better fit for how this trade actually works. A distributor's
 * sales desk reads WhatsApp all day and opens attachments rarely; a
 * two-line message with the parts and a link gets a price back in an
 * hour, and a PDF gets opened tomorrow. So the requirement travels as
 * TEXT — the same text in both channels, so that a vendor who gets both
 * does not have to work out whether they are two different enquiries.
 *
 * ── WHAT IS IN IT ────────────────────────────────────────────────────
 *
 * The parts, the quantities, the date an answer is needed by, and one
 * link to answer on. Nothing else: no prices (that is the question), no
 * customer (see requisitionForVendor — a distributor who learns whose
 * order this is has the one thing a reseller sells), and no mention of
 * who else was asked.
 *
 * ── WHAT IT NEVER SAYS ───────────────────────────────────────────────
 *
 * It never says "order", "confirmed" or "PO". A vendor who reads this as
 * an instruction to ship has been misled by us, and the words are the
 * only thing stopping that.
 */

export interface NoticeParts {
  subject: string;
  /** Plain text, for the email body and as the WhatsApp message. */
  body: string;
  /** The shorter form, because WhatsApp is read on a phone. */
  whatsapp: string;
}

/** "10 x HP EliteBook 840 G11 (9G0K8PT)" */
export function lineLabel(line: Requisition["lines"][number]): string {
  const qty = Number(line.qty) > 0 ? Number(line.qty) : 1;
  const unit = (line.unit ?? "").trim();
  const sku = (line.sku ?? "").trim();
  const desc = (line.desc ?? "").trim() || "Item";
  return `${qty}${unit ? " " + unit : ""} x ${desc}${sku ? ` (${sku})` : ""}`;
}

const dateLabel = (iso: string | undefined): string => {
  const s = String(iso ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "";
  const d = new Date(`${s}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

/** How many lines a WhatsApp message spells out before it stops. The rest
 *  are on the link; a message that scrolls for a minute is not read. */
export const WHATSAPP_LINES = 6;

export interface NoticeInput {
  req: Requisition;
  /** The company asking, as the vendor should recognise it. */
  companyName: string;
  /** Who to reply to, when they would rather reply than use the link. */
  buyerName?: string;
  buyerPhone?: string;
  /** This vendor's own link. One per vendor — see the invites table. */
  link: string;
  vendorName?: string;
}

/**
 * The email and the WhatsApp, from one requisition.
 *
 * The same facts in both, deliberately. A vendor who gets the email and
 * the WhatsApp must see one enquiry, not two.
 */
export function requisitionNotice(input: NoticeInput): NoticeParts {
  /* The customer comes off before a word is composed. BELT AND BRACES
     TODAY: nothing below reads customerName or privateNotes, so removing
     this line changes no output and no test catches it. It stays because
     the next person to add a line to this message — "for our customer
     {{x}}", "ref {{privateNotes}}" — should find the fields already gone
     rather than find them available. */
  const req = requisitionForVendor(input.req);
  const number = (req.number ?? "").trim();
  const by = dateLabel(req.closesAt);
  const lines = req.lines ?? [];

  const subject = `${input.companyName}: price request${number ? ` ${number}` : ""}`
    + (lines.length === 1 ? ` — ${lineLabel(lines[0]!)}` : ` — ${lines.length} item${lines.length === 1 ? "" : "s"}`);

  const greeting = input.vendorName ? `Dear ${input.vendorName},` : "Dear Sir / Madam,";

  const body = [
    greeting,
    "",
    `We are looking to buy the following and would like your best price.`,
    "",
    ...lines.map((l, i) => `${i + 1}. ${lineLabel(l)}`),
    "",
    ...(req.notes ? [req.notes, ""] : []),
    by ? `Please send your prices by ${by}.` : "Please send your prices at your earliest.",
    "",
    "You can enter them here, which is the quickest way for us to compare:",
    input.link,
    "",
    "Please include the GST rate, the delivery time in working days, and anything you charge for freight.",
    "",
    "This is a request for prices only. It is not an order.",
    "",
    `${input.buyerName ? input.buyerName + "\n" : ""}${input.companyName}`,
    ...(input.buyerPhone ? [input.buyerPhone] : []),
  ].join("\n");

  const shown = lines.slice(0, WHATSAPP_LINES);
  const more = lines.length - shown.length;

  const whatsapp = [
    `*${input.companyName}* — price request${number ? ` ${number}` : ""}`,
    "",
    ...shown.map((l, i) => `${i + 1}. ${lineLabel(l)}`),
    ...(more > 0 ? [`...and ${more} more item${more === 1 ? "" : "s"}`] : []),
    "",
    by ? `Best price by ${by} please.` : "Best price please.",
    "Enter it here:",
    input.link,
    "",
    "Request for prices only — not an order.",
  ].join("\n");

  return { subject, body, whatsapp };
}

/* ── who gets it ───────────────────────────────────────────────────── */

export interface Reachable {
  vendorId: string;
  vendorName: string;
  emails: string[];
  phones: string[];
}

export interface SendPlan {
  /** Vendors that can be reached one way or the other. */
  reachable: Reachable[];
  /** Vendors with neither an address nor a number, named so somebody can
   *  fix the record rather than wondering why no price came back. */
  unreachable: string[];
}

const cleanEmail = (v: unknown): string => {
  const e = String(v ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : "";
};

/** Digits only, with the country code. "+91 98100 12345" → "919810012345" */
export const cleanPhone = (v: unknown): string => {
  const digits = String(v ?? "").replace(/\D/g, "");
  if (digits.length === 10) return "91" + digits;       // an Indian number, as typed
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits.length >= 10 && digits.length <= 15 ? digits : "";
};

/**
 * Who the requisition can actually go to.
 *
 * BOTH CHANNELS, NOT ONE OR THE OTHER. A vendor with an address and a
 * number gets both, because the whole point of asking in two places is
 * that one of them is read. Duplicates are folded — the same address
 * listed against two contacts is one message.
 *
 * A vendor nobody can reach is REPORTED, not skipped quietly. Silence
 * from a vendor who was never written to looks exactly like silence from
 * one who ignored you, and only one of those is worth chasing.
 */
export function planSend(
  vendors: ReadonlyArray<{
    id: string;
    name?: string;
    contacts?: ReadonlyArray<{ email?: string; phone?: string; forQuotes?: boolean }>;
  }>,
): SendPlan {
  const reachable: Reachable[] = [];
  const unreachable: string[] = [];

  for (const v of vendors) {
    const contacts = v.contacts ?? [];
    const marked = contacts.filter((c) => c.forQuotes);
    const use = marked.length ? marked : contacts;

    const emails = [...new Set(use.map((c) => cleanEmail(c.email)).filter(Boolean))];
    const phones = [...new Set(use.map((c) => cleanPhone(c.phone)).filter(Boolean))];

    if (!emails.length && !phones.length) {
      unreachable.push(v.name?.trim() || v.id);
      continue;
    }
    reachable.push({ vendorId: v.id, vendorName: v.name?.trim() || v.id, emails, phones });
  }

  return { reachable, unreachable };
}
