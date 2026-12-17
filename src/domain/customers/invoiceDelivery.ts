/**
 * Getting an invoice the accountant has already raised to the customer.
 *
 * ── WHAT WAS ASKED FOR ───────────────────────────────────────────────
 *
 * "invoices to be uploaded by accountant manually here, so that it can go
 * to customer via email and whatsapp."
 *
 * ── WHAT EACH CHANNEL CAN ACTUALLY CARRY ────────────────────────────
 *
 * EMAIL CARRIES THE FILE. The upload is attached to the message, so the
 * customer receives the same PDF the accountant raised, not a retyped
 * version of it.
 *
 * WHATSAPP CARRIES THE FACTS, NOT THE FILE. The connected provider sends
 * text, and a browser here cannot mint a link to the stored file that
 * outlives the next few minutes — by deliberate design in blobStore, so
 * that a browser which could ask for a week-long link would be a browser
 * that could mint one. So the WhatsApp message states the number, the
 * amount and the date, and says plainly that the copy has gone to the
 * email address it went to. It never says "attached", because nothing is:
 * a message claiming an attachment the customer cannot find is worse than
 * no message, and sends them hunting through their phone for it.
 *
 * Both are sent from the same facts, so the two cannot describe different
 * invoices.
 */

export interface InvoiceDeliveryFacts {
  invoiceNo: string;
  /** Already formatted — "Rs. 1,18,000.00". This module does no money. */
  amount: string;
  /** Already formatted — "15 Jan 2027", or "". */
  date: string;
  dueDate: string;
  /** The seller, as the customer knows them. */
  us: string;
  contact: string;
  /** Where the email went, or "" if it did not. */
  emailedTo: string;
}

const text = (v: unknown): string => String(v ?? "").trim();

const firstName = (full: string): string => text(full).split(/\s+/)[0] || "there";

/**
 * The WhatsApp message.
 *
 * Short, because it is read on a phone in a notification. Every figure on
 * it is also on the invoice, so the customer can check the message against
 * the document without opening either twice.
 */
export function invoiceWhatsApp(facts: InvoiceDeliveryFacts): string {
  const no = text(facts.invoiceNo);
  const lines = [
    `Hello ${firstName(facts.contact)},`,
    "",
    no ? `Invoice ${no}${facts.date ? ` dated ${text(facts.date)}` : ""} for ${text(facts.amount)}.`
       : `Your invoice${facts.date ? ` dated ${text(facts.date)}` : ""} for ${text(facts.amount)}.`,
    text(facts.dueDate) ? `Payment is due by ${text(facts.dueDate)}.` : "",
    "",
    /* WHERE THE COPY IS. Told, not implied — this message has no file on
       it, and the customer needs to know which inbox to look in. */
    facts.emailedTo
      ? `A copy has been emailed to ${text(facts.emailedTo)}.`
      : "A copy will follow by email. Reply here if you would rather we sent it another way.",
    "",
    `Thank you,\n${text(facts.us) || "our team"}`,
  ];
  return lines.filter((l, i) => l !== "" || lines[i - 1] !== "").join("\n").trim();
}

export interface DeliveryPlan {
  /** Channels that can be tried, in the order they are sent. */
  channels: ("email" | "whatsapp")[];
  /** Why a channel is not being used, in words a person can act on. */
  blocked: string[];
}

const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Digits only, country code included. "" when there is no usable number. */
export function cleanPhone(raw: string | null | undefined): string {
  const digits = text(raw).replace(/\D+/g, "");
  return digits.length >= 10 && digits.length <= 15 ? digits : "";
}

/**
 * Which channels this customer can actually be reached on.
 *
 * NOTHING IS SILENTLY SKIPPED. A missing mobile is reported as a missing
 * mobile, because the accountant who pressed Send believes the invoice went
 * both ways, and the one person who can add the number is standing right
 * there.
 */
export function planInvoiceDelivery(opts: {
  email: string | null | undefined;
  phone: string | null | undefined;
  wantEmail: boolean;
  wantWhatsApp: boolean;
}): DeliveryPlan {
  const channels: ("email" | "whatsapp")[] = [];
  const blocked: string[] = [];

  const email = text(opts.email);
  if (opts.wantEmail) {
    if (LOOKS_LIKE_EMAIL.test(email)) channels.push("email");
    else {
      blocked.push(email
        ? `"${email}" does not look like an email address, so the invoice was not emailed.`
        : "This customer has no email address, so the invoice was not emailed.");
    }
  }

  if (opts.wantWhatsApp) {
    if (cleanPhone(opts.phone)) channels.push("whatsapp");
    else {
      blocked.push(text(opts.phone)
        ? `"${text(opts.phone)}" is not a mobile number WhatsApp can reach. Include the country code.`
        : "This customer has no mobile number, so nothing went by WhatsApp.");
    }
  }

  return { channels, blocked };
}

/**
 * What to tell the person who pressed Send.
 *
 * SAYS WHAT DID NOT HAPPEN. "Sent" when half of it failed is the sentence
 * that makes somebody stop checking, and an invoice the customer never got
 * is discovered a month later when the payment does not arrive.
 */
export function deliveryReport(opts: {
  emailed: string;
  whatsapped: string;
  failed: { channel: string; error: string }[];
  blocked: string[];
}): { ok: boolean; message: string } {
  const went: string[] = [];
  if (opts.emailed) went.push(`emailed to ${opts.emailed}`);
  if (opts.whatsapped) went.push(`sent on WhatsApp to ${opts.whatsapped}`);

  const problems = [
    ...opts.failed.map((f) => `${f.channel}: ${f.error}`),
    ...opts.blocked,
  ];

  if (went.length === 0) {
    return {
      ok: false,
      message: problems.length
        ? `The invoice was not sent. ${problems.join(" ")}`
        : "The invoice was not sent.",
    };
  }

  const sent = `Invoice ${went.join(" and ")}.`;
  return {
    ok: problems.length === 0,
    message: problems.length ? `${sent} But ${problems.join(" ")}` : sent,
  };
}
