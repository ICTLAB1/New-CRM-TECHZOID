import { IS_SAAS } from "../edition";
import { escapeHtml } from "../integrations/emailTemplate";
import { REVIEW_URL } from "../integrations/reviewInvite";

/**
 * Asking a customer for a review.
 *
 * THE WORDING IS THE BUSINESS'S, NOT THIS FILE'S. It was given exactly as
 * it appears below and is seeded into settings on first use, where an
 * Admin edits it. Nothing here rewrites it, shortens it or "improves" the
 * tone: a review request is the company speaking in its own voice to
 * somebody who already paid them, and the one thing worse than asking
 * badly is asking in words the sender did not choose.
 *
 * THE PLACEHOLDERS ARE REPLACED ONCE, HERE, so the preview a sender reads
 * and the message a customer receives are built by the same function with
 * the same inputs. A preview assembled separately from the send is a
 * preview that can be wrong, and this one is shown precisely so somebody
 * can take responsibility for what goes out under their name.
 */

export interface FeedbackTemplate {
  subject: string;
  body: string;
}

/** Exactly as supplied. Seeded into settings; an Admin may edit it there. */
const TECHZOID_TEMPLATE: FeedbackTemplate = {
  subject: "A quick favour?",
  body: `Hi {Name},

It's been a pleasure supporting {Company} with your {product}.

We're a growing team, and honest feedback from customers like you is what helps other businesses decide who to trust with their software. Would you be willing to leave a short review?

Google: ${REVIEW_URL}
Trustpilot: https://www.trustpilot.com/evaluate/techzoidtechnologies.com

A sentence or two about what worked (pricing, speed, support) is more than enough. And if anything could have gone better, just reply here. We'd love to know.

Thank you,
Team TechZoid Technologies`,
};

/** The subscription edition's starting point: no company's links or name. */
const NEUTRAL_TEMPLATE: FeedbackTemplate = {
  subject: "A quick favour?",
  body: `Hi {Name},

It's been a pleasure supporting {Company} with your {product}.

Honest feedback from customers like you helps other businesses decide who to trust. Would you be willing to leave a short review?

[Add your Google review link here]

A sentence or two about what worked is more than enough. And if anything could have gone better, just reply here.

Thank you,
[Your company name]`,
};

export const DEFAULT_TEMPLATE: FeedbackTemplate = IS_SAAS ? NEUTRAL_TEMPLATE : TECHZOID_TEMPLATE;

/** When nobody can tell us what they bought. */
export const DEFAULT_PRODUCT = "software licences";

export interface FeedbackFields {
  /** The contact's full name, as the CRM holds it. */
  contact?: string | null;
  company?: string | null;
  product?: string | null;
}

/**
 * The first name, or "there".
 *
 * "Hi ," is the giveaway of a mail merge and the reason a reader stops
 * believing a person wrote it. "Hi there," is what somebody would type if
 * they could not remember, which is the honest fallback.
 *
 * First word only: the CRM holds "R. Menon" and "Pratik Kumar" alike, and
 * "Hi Pratik Kumar," reads like a letter from a bank.
 */
export function firstName(contact?: string | null): string {
  const first = String(contact ?? "").trim().split(/\s+/)[0] ?? "";
  /* An initial is not a name — "Hi R.," is worse than "Hi there,". */
  const useful = first.replace(/[.,]/g, "").length >= 2;
  return useful ? first.replace(/,$/, "") : "there";
}

/** Fill the placeholders. Unknown ones are left alone rather than blanked. */
export function fill(text: string, fields: FeedbackFields): string {
  const name = firstName(fields.contact);
  const company = String(fields.company ?? "").trim() || "your business";
  const product = String(fields.product ?? "").trim() || DEFAULT_PRODUCT;
  return text
    .replace(/\{Name\}/g, name)
    .replace(/\{Company\}/g, company)
    .replace(/\{product\}/g, product);
}

export interface RenderedEmail {
  subject: string;
  /** The plain-text alternative. Always sent. */
  text: string;
  html: string;
}

/* A line that is only "Label: https://…" — the two review links. Matched
   rather than hardcoded so an Admin who edits the template, or adds a
   third site, still gets buttons instead of a bare URL. */
const LINK_LINE = /^([A-Za-z][\w .&'-]{0,40}):\s*(https?:\/\/\S+)$/;

/**
 * Build the message.
 *
 * THE HTML IS DERIVED FROM THE BODY, not written separately. Two copies of
 * a message drift the moment somebody edits one, and the one they edit is
 * always the plain one while the customer always receives the other.
 */
export function renderFeedbackEmail(
  template: FeedbackTemplate,
  fields: FeedbackFields,
): RenderedEmail {
  const subject = fill(template.subject, fields).trim() || DEFAULT_TEMPLATE.subject;
  const text = fill(template.body, fields);

  const blocks = text.split(/\n{2,}/).map((block) => {
    const lines = block.split("\n");
    const links = lines.map((l) => LINK_LINE.exec(l.trim())).filter(Boolean);

    /* A block that is nothing but review links becomes the buttons. */
    if (links.length > 0 && links.length === lines.filter((l) => l.trim()).length) {
      const buttons = links
        .map((m) => {
          const label = escapeHtml(m![1]);
          const href = escapeHtml(m![2]);
          return `<a href="${href}" style="display:inline-block;margin:0 10px 10px 0;padding:11px 20px;background:#EE6A24;color:#ffffff;border-radius:8px;font-weight:700;text-decoration:none">Review us on ${label}</a>`;
        })
        .join("");
      return `<p style="margin:0 0 18px">${buttons}</p>`;
    }

    /* Everything else is a paragraph, with single newlines kept as breaks
       — a signature is three lines and one paragraph. */
    return `<p style="margin:0 0 16px">${lines.map((l) => escapeHtml(l)).join("<br />")}</p>`;
  });

  const html = [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1B1F2A">',
    blocks.join(""),
    "</div>",
  ].join("");

  return { subject, text, html };
}

/* ── what they bought ───────────────────────────────────────────────── */

export interface ProductSource {
  customerId?: string | null;
  status?: string | null;
  /** Epoch milliseconds, or 0 when unknown. */
  updatedAt?: number;
  date?: string | null;
  /* `desc` is what a line item calls it in this schema — see
     src/domain/tax/types.ts. Not `description`, which is what it looks
     like it should be and what an earlier draft of this read. */
  items?: { desc?: string | null }[];
}

/* A quotation that became business. Anything else is a proposal, and
   thanking somebody for something they did not buy is worse than being
   vague. */
const WON = new Set(["accepted", "won", "ordered", "invoiced", "paid"]);

/**
 * What to say the customer bought, from their most recent won document.
 *
 * AT MOST TWO NAMED, because "your Microsoft 365 Business Premium,
 * Defender for Business, Veeam Backup, FortiGate 100F and Acrobat Pro"
 * is not a sentence anybody wants to read about themselves. Beyond two it
 * falls back to the general phrase, which is what the sender would have
 * said out loud.
 *
 * Returns "" when nothing qualifies, so the caller can show the default
 * and the sender can type over it — the field is editable precisely
 * because this guess is a guess.
 */
export function productFor(customerId: string, docs: readonly ProductSource[]): string {
  const won = docs
    .filter((d) => d.customerId === customerId)
    .filter((d) => WON.has(String(d.status ?? "").toLowerCase()))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || String(b.date ?? "").localeCompare(String(a.date ?? "")));

  const latest = won[0];
  if (!latest) return "";

  const names = (latest.items ?? [])
    .map((i) => String(i.desc ?? "").trim())
    .filter(Boolean);

  const unique = [...new Set(names)];
  if (unique.length === 0) return "";
  if (unique.length === 1) return unique[0]!;
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  return "";
}
