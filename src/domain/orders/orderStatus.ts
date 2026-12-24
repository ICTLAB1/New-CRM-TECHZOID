/**
 * Telling a customer where their order has got to — and, when it is done,
 * handing over what they bought.
 *
 * TWO MOMENTS, NOT A STATUS FEED. A reseller's customer wants to hear
 * exactly twice: once when the money has landed and the order is with the
 * vendor, and once when the thing they paid for is theirs. Anything
 * between those is noise from the customer's side of the desk, so this
 * file knows two stages and no others.
 *
 * THE KEYS ARE THE DANGEROUS PART. An activation key is a bearer
 * credential: whoever reads it can redeem it, once. That shapes nearly
 * every rule below —
 *
 *   · keys ride on the COMPLETION mail only. A key sent while the order
 *     is still "being processed" contradicts the sentence next to it, and
 *     a customer who redeems early then disputes the invoice has a point.
 *   · the WhatsApp nudge NEVER carries one. WhatsApp is read on a phone
 *     that is far more often shared, screen-shared, or backed up to
 *     somebody else's cloud than a mailbox is. The nudge says the mail has
 *     landed; the mail carries the key.
 *   · the timeline gets maskKey(), not the key. The activities table is
 *     readable by Sales; the keys table is not. Writing the real key into
 *     a note would hand it straight back through the door the schema
 *     closes.
 *
 * WHAT THIS FILE WILL NOT DO is write the redemption steps for you. It
 * would be easy to ship "go to account.microsoft.com and paste the key",
 * and it would be wrong about as often as vendors reorganise their
 * portals, which is constantly. A redemption link that 404s in a mail
 * carrying a licence the customer just paid for is worse than no link.
 * The steps are the sender's words, kept from last time — see
 * REDEMPTION_PLACEHOLDER.
 */

export type OrderStage = "processing" | "completed";

/** One licence, as it will be printed. */
export interface ActivationKey {
  /** What the key is for, in the customer's language: "Microsoft 365 Business Standard". */
  product: string;
  /** The credential itself. Never logged, never put in a note, never sent over WhatsApp. */
  key: string;
}

export interface OrderStatusFields {
  /** The company we are writing to. */
  customerName: string;
  /** The person, when we know one. Falls back to a company-wide greeting. */
  contactName?: string | null;
  /** Our own reference, so a reply can be matched to the order. */
  orderRef?: string | null;
  /** What was bought, one line each. Printed as a list; empty prints nothing. */
  items?: readonly string[] | null;
  stage: OrderStage;
  /** Completion only — see the note at the top of this file. */
  keys?: readonly ActivationKey[] | null;
  /** The sender's own redemption instructions. Free text, blank lines split paragraphs. */
  redemption?: string | null;
  senderName: string;
}

/**
 * What the sender sees in the redemption box before they type.
 *
 * Deliberately not a set of steps. It is a prompt to write them, because
 * the steps differ per vendor and per programme and this file has no
 * business guessing which.
 */
export const REDEMPTION_PLACEHOLDER =
  "How to redeem this — the portal to sign in to, where to paste the key, "
  + "and who to contact if it does not take.";

const clean = (v: unknown): string => String(v ?? "").trim();

/** Keys with nothing in them are not keys. Order is kept. */
export function usableKeys(keys?: readonly ActivationKey[] | null): ActivationKey[] {
  return (keys ?? [])
    .map((k) => ({ product: clean(k?.product), key: clean(k?.key) }))
    .filter((k) => k.key !== "");
}

/**
 * Enough of a key to tell two apart, and not enough to use.
 *
 * THE LAST FOUR, never the first. Vendors put the predictable part at the
 * front — a batch of Microsoft keys can share their opening block — so a
 * leading fragment identifies nothing while still giving away real
 * characters.
 *
 * A key too short to mask is replaced outright rather than passed
 * through: something that arrives in this function is a credential, and
 * the one thing this must never do is return one.
 */
export function maskKey(key: unknown): string {
  const k = clean(key);
  if (!k) return "";
  const tail = k.slice(-4);
  return k.length <= 4 ? "••••" : `••••${tail}`;
}

/** The subject line. The reference is in it so a reply threads to the order. */
export function orderStatusSubject(fields: OrderStatusFields, companyName = ""): string {
  const ref = clean(fields.orderRef);
  const who = clean(companyName);
  const what = fields.stage === "completed" ? "Your order is complete" : "Your order is confirmed";
  return [what, ref ? `— ${ref}` : "", who ? `| ${who}` : ""].filter(Boolean).join(" ");
}

/** "Dear Rajesh," — or the company when nobody is named. */
export function greeting(fields: OrderStatusFields): string {
  const person = clean(fields.contactName);
  if (person) return `Dear ${person},`;
  const co = clean(fields.customerName);
  return co ? `Dear ${co} team,` : "Hello,";
}

/**
 * The letter, as plain text. buildEmailHtml turns blank lines into
 * paragraphs, so this is the single source for both parts of the MIME
 * message — the text one is not a second draft that can drift.
 *
 * The keys are NOT in here. They are rendered separately so they can be
 * set in a monospace box: a customer retyping a licence needs to tell 0
 * from O and 1 from l, which a proportional font actively prevents.
 */
export function orderStatusBody(fields: OrderStatusFields): string {
  const out: string[] = [greeting(fields)];
  const ref = clean(fields.orderRef);
  const items = (fields.items ?? []).map(clean).filter(Boolean);

  if (fields.stage === "processing") {
    out.push(
      "Thank you for your order. We have it, and it is now being processed with the vendor."
        + (ref ? ` Your reference for this order is ${ref}.` : ""),
    );
  } else {
    out.push(
      "Your order is complete." + (ref ? ` This is against our reference ${ref}.` : ""),
    );
  }

  if (items.length) {
    out.push(
      (fields.stage === "completed" ? "What has been delivered:" : "What is on order:")
        + "\n" + items.map((i) => `• ${i}`).join("\n"),
    );
  }

  if (fields.stage === "processing") {
    out.push("We will write again the moment it is ready. If anything about this order needs to change, reply to this email and it will come straight to me.");
  } else {
    out.push("If anything here does not look right, or you need a hand getting started, reply to this email and it will come straight to me.");
  }

  out.push(`Best regards,\n${clean(fields.senderName)}`);
  return out.filter(Boolean).join("\n\n");
}

/**
 * The short note that says an email has arrived.
 *
 * NO KEY, NO ITEM LIST, NO REFERENCE TO WHAT WAS BOUGHT beyond the fact
 * of the order. This goes to a phone number, and a phone is the one
 * device in this story most likely to be handed to somebody else.
 */
export function whatsAppNudge(fields: OrderStatusFields, companyName = ""): string {
  const ref = clean(fields.orderRef);
  const who = clean(companyName);
  const what = fields.stage === "completed"
    ? "Your order is complete"
    : "Your order is confirmed and being processed";
  return [
    `${what}${ref ? ` (${ref})` : ""}.`,
    "The details are in the email we have just sent you.",
    who ? `— ${who}` : "",
  ].filter(Boolean).join(" ");
}

/**
 * What goes on the customer's timeline.
 *
 * Masked, because Sales can read activities and cannot read the keys
 * table. See the file header.
 */
export function timelineNote(fields: OrderStatusFields): string {
  const keys = usableKeys(fields.keys);
  const ref = clean(fields.orderRef);
  const stage = fields.stage === "completed" ? "Order completed" : "Order confirmed";
  const head = `${stage}${ref ? ` (${ref})` : ""} — emailed to the customer.`;
  if (!keys.length) return head;
  const listed = keys
    .map((k) => (k.product ? `${k.product}: ${maskKey(k.key)}` : maskKey(k.key)))
    .join(", ");
  return `${head} ${keys.length} activation ${keys.length === 1 ? "key" : "keys"} sent — ${listed}`;
}

/**
 * Whether this is safe to send, and what to say when it is not.
 *
 * Keys on a processing mail are refused rather than quietly dropped: a
 * sender who pasted them meant to send them, and silently posting the
 * letter without them is how a customer ends up waiting for an email that
 * already went.
 */
export function problemWith(fields: OrderStatusFields): string | null {
  if (fields.stage === "processing" && usableKeys(fields.keys).length) {
    return "Activation keys go on the completion email, not the confirmation. Switch this to \"Order complete\", or take the keys out.";
  }
  if (fields.stage === "completed" && clean(fields.redemption) && !usableKeys(fields.keys).length) {
    return "There are redemption steps here but no key to redeem. Add the key, or clear the steps.";
  }
  return null;
}
