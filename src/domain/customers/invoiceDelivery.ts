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

const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

/**
 * How many may be copied.
 *
 * An invoice is not a mailing list. The field is free text, and a paste of
 * a whole address book would otherwise go out visibly under the customer's
 * own name with nobody having looked at it. The same cap, and the same
 * rules, as the renewal notices use on the server — see
 * netlify/lib/renewalCc.mjs, which is the copy that governs the automated
 * mail. Two copies because one runs in a browser and one in Node; they
 * agree, and the tests on each side say what they agree about.
 */
export const MAX_CC = 10;

/** Comma, semicolon, newline or plain space — however people paste them. */
const SEPARATORS = /[,;\s]+/;

/**
 * The Cc list for one invoice, from the field as somebody typed it.
 *
 * NOBODY IS BOTH TO AND CC. That is a duplicate in one inbox and a reply
 * thread showing the same person twice.
 *
 * THE SPELLING THEY TYPED IS KEPT. Only the comparison ignores case: the
 * part before the @ is case-sensitive by the letter of the spec, and
 * rewriting somebody's address is not this function's business.
 */
export function ccList(raw: string | null | undefined, to = ""): string[] {
  const seen = new Set<string>();
  const skip = text(to).toLowerCase();
  if (skip) seen.add(skip);

  const out: string[] = [];
  for (const part of String(raw ?? "").split(SEPARATORS)) {
    /* A paste from a mail client arrives as `Rahul <rahul@example.com>`. */
    const address = part.trim().replace(/^<|>$/g, "");
    if (!LOOKS_LIKE_EMAIL.test(address)) continue;
    const key = address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(address);
    if (out.length >= MAX_CC) break;
  }
  return out;
}

/**
 * Everyone copied on something sent to a customer.
 *
 * TWO LISTS THAT ARE NOT THE SAME LIST, merged here so every screen
 * merges them the same way:
 *
 *   OURS — one configured address that copies somebody here on what goes
 *   out. It is the same for every customer.
 *
 *   THEIRS — the standing list on the customer's own record: a purchase
 *   manager, whoever approves the spend. REPORTED: "this must be sent
 *   always cc to and for renewals too." It began as the renewal
 *   reminder's Cc and was honoured by nothing else, which made it a list
 *   nobody could rely on.
 *
 * Plus whatever somebody typed for this one send, which goes first: if
 * the cap bites, the deliberate choice is the one that should survive.
 */
export function standingCc(opts: {
  /** Typed for this send. Kept ahead of the stored lists. */
  typed?: string | null;
  /** The customer's own standing list, as the record holds it. */
  customer?: string | null;
  /** Our own configured copy address. */
  ours?: string | null;
  /** The addressee, who is never also copied. */
  to?: string;
}): string[] {
  const all = [opts.typed, opts.customer, opts.ours]
    .map((part) => String(part ?? "").trim())
    .filter(Boolean)
    .join(", ");
  return ccList(all, opts.to ?? "");
}

export interface DeliveryPlan {
  /** Channels that can be tried, in the order they are sent. */
  channels: ("email" | "whatsapp")[];
  /** Why a channel is not being used, in words a person can act on. */
  blocked: string[];
}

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
 * Whether an uploaded invoice can go to the customer on its own.
 *
 * "when we upload invoice, customer must get invoice on email and
 * whatsapp automatically." It does — and the three ways that can fail
 * each need a different answer, which is why this is a decision and not
 * an `if` in a click handler:
 *
 * SEND: there is a channel and a way to reach it. Nothing to ask.
 *
 * TELL: invoice mail is switched off for this workspace. Somebody chose
 * that deliberately in Settings; reopening a dialog would argue with
 * their own decision every time a bill is saved. Say it and stop.
 *
 * ASK: there is nothing to send to, or no server to send with. The
 * invoice still has to reach the customer, so the Send dialog opens
 * carrying the reason — a toast that scrolls away is how an invoice
 * quietly never goes.
 */
export function autoSendDecision(opts: {
  /** The Settings switch for invoice mail. */
  on: boolean;
  /** False in a preview with no server behind it. */
  canSend: boolean;
  plan: DeliveryPlan;
}): { action: "send" | "tell" | "ask"; reason: string } {
  if (!opts.on) {
    return {
      action: "tell",
      reason: "Invoice emails are switched off in Settings, so nothing was sent.",
    };
  }
  if (!opts.canSend) {
    return { action: "ask", reason: "Sending needs a deployed site." };
  }
  if (opts.plan.channels.length === 0) {
    return {
      action: "ask",
      reason: opts.plan.blocked.join(" ") || "There is nowhere to send this invoice.",
    };
  }
  return { action: "send", reason: "" };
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
  /** Who else got a copy. Said out loud, because a copy that goes to
   *  somebody's purchase manager without anybody noticing is the kind of
   *  thing people want to have been told about. */
  copied?: readonly string[];
  /** What was actually sent, for the sentence this builds. Defaults to an
   *  invoice, because that is what this route carried first and most.
   *
   *  NAME THE DOCUMENT THAT WAS SENT. A receipt voucher goes out by this
   *  same route — same mailbox, same WhatsApp, same report — and was
   *  being announced as "Invoice emailed to …" the moment it issued.
   *  Those are different documents with different meanings: an invoice
   *  asks to be paid, a receipt voucher acknowledges money already
   *  received. Telling somebody their customer has been sent an invoice
   *  when the customer was sent a receipt invites exactly the wrong next
   *  move, from whoever reads it and from whoever they tell. */
  noun?: string;
}): { ok: boolean; message: string } {
  const what = String(opts.noun ?? "").trim() || "Invoice";
  /* Mid-sentence the whole name reads lowercase: "the receipt voucher was
     not sent", not "the receipt Voucher". Only where a word is NOT plain
     Title Case — an acronym, or a name carrying its own capital — is it
     left alone, so a "GST Invoice" does not become a "gST invoice". */
  const lower = what
    .split(" ")
    .map((w) => (/^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w))
    .join(" ");
  const went: string[] = [];
  if (opts.emailed) {
    const copies = opts.copied ?? [];
    went.push(copies.length
      ? `emailed to ${opts.emailed}, copying ${copies.join(", ")}`
      : `emailed to ${opts.emailed}`);
  }
  if (opts.whatsapped) went.push(`sent on WhatsApp to ${opts.whatsapped}`);

  const problems = [
    ...opts.failed.map((f) => `${f.channel}: ${f.error}`),
    ...opts.blocked,
  ];

  if (went.length === 0) {
    return {
      ok: false,
      message: problems.length
        ? `The ${lower} was not sent. ${problems.join(" ")}`
        : `The ${lower} was not sent.`,
    };
  }

  const sent = `${what} ${went.join(" and ")}.`;
  return {
    ok: problems.length === 0,
    message: problems.length ? `${sent} But ${problems.join(" ")}` : sent,
  };
}
