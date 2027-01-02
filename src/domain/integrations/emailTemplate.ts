import { arabicLabel } from "../documents/arabicLabels";
import { reviewInviteHtml, reviewInviteText } from "./reviewInvite";
import { automatedNotice, type AutomatedKind } from "./automated";
/**
 * The HTML a customer actually receives.
 *
 * Pure and tested: no DOM, no network, no clock. What goes out to a customer
 * is the one thing in this product that cannot be taken back, so the markup
 * is built here where it can be asserted rather than assembled inline at the
 * point of sending.
 *
 * WRITTEN FOR EMAIL CLIENTS, NOT BROWSERS. Outlook renders through Word,
 * Gmail strips <style> blocks and anything it does not recognise. So:
 * tables for layout, inline styles only, no flexbox, no grid, no external
 * stylesheet, web-safe fonts with a stack behind them. It looks plainer than
 * the app deliberately — a design that degrades badly in Outlook reaches the
 * customer looking broken, which is worse than plain.
 *
 * A PLAIN-TEXT VERSION GOES ALONGSIDE IT. Some clients show it, spam filters
 * score messages without one worse, and it is what a screen reader reads
 * first. Both come from the same inputs, so they cannot say different things.
 */

export interface EmailSender {
  name?: string;
  email?: string;
  phone?: string;
  /**
   * THERE IS NO JOB TITLE ON AN EMAIL FROM THIS CRM.
   *
   * ── OFF, ON, AND OFF AGAIN ───────────────────────────────────────
   *
   * It printed originally, was taken out at the company's request, came
   * back at the company's request, and is out again at the company's
   * request: "all crm emails must not show me as managing director."
   *
   * THE FIELD IS REMOVED RATHER THAN ACCEPTED AND IGNORED, each time,
   * for the reason this comment has carried through all three rounds: a
   * property that type-checks and silently does nothing is how somebody
   * later sets it, sees no change, and goes looking for a bug that is
   * really a decision. Turning it back on is an edit here, deliberately.
   *
   * THE QUOTATION PDF IS NOT AN EMAIL and still prints
   * settings.signatoryDesignation under the signature — that names
   * whoever signs on behalf of the company, it is a document rather
   * than a message from a person, and it was not what was asked about.
   */
}

export interface EmailCompany {
  name?: string;
  tagline?: string;
  website?: string;
  phone?: string;
  email?: string;
  logo?: string;
  addressLines?: string[];
  gstin?: string;
  pan?: string;
  cin?: string;
  /** Certification names, as TEXT — printed in the footer, and what a
   *  reader with pictures off has instead of the marks. The words always
   *  render, which is why they are not optional on the badges below. */
  certifications?: string[];
  /** More than one number, each with the place it rings — "INDIA", "UAE".
   *  `phone` above is still the company's main line; this is for a business
   *  that answers in two countries and says so on its signature. */
  phones?: Array<{ label: string; number: string }>;
  /** Each office's postal address, labelled by the place it is in. A
   *  reseller bidding for government work is asked for its registered
   *  address often enough that having it on every email saves a round
   *  trip. Empty ones are dropped rather than printed as a bare label. */
  offices?: Array<{ label: string; address: string }>;
  /** The one line that says what the company actually sells — "Enterprise
   *  Software Licensing | Microsoft | Adobe | …". Written out as text, not
   *  baked into the strip, so it is searchable in a mail client and still
   *  there when images are blocked. */
  services?: string;
  /**
   * The designed signature strip, as an image.
   *
   * ADDED BENEATH THE WRITTEN SIGNATURE, NEVER INSTEAD OF IT. A designed
   * strip carries partner badges and certification marks that cannot be set
   * in type, and it is what the company wants on its mail. But most clients
   * block a remote image until the reader asks for it, and Outlook on
   * Windows blocks it by default — so an email whose whole signature is one
   * image arrives, for a great many readers, as an empty box where the
   * sender's name and number should be. The text block above it is what
   * always renders; this is the part that makes it look like the company.
   *
   * `src` must be an absolute https URL. A relative path resolves against
   * nothing inside a mail client, and a `data:` URI is stripped outright by
   * Gmail — the two ways this silently turns into a broken image.
   *
   * `alt` is not decoration: it is what a reader sees when the image is
   * blocked, so it should say in words what the strip claims in pictures.
   */
  signatureImage?: { src: string; alt: string; width?: number } | null;

  /**
   * Whether the decorative artwork is drawn.
   *
   * ── SET BY THE TEMPLATE, NOT BY THE CALLER ───────────────────────
   *
   * buildEmailHtml derives this from `showcase`, so every helper below
   * gets the answer without twenty signatures having to carry it.
   *
   * ── WHAT "DECORATIVE" MEANS HERE ─────────────────────────────────
   *
   * A quotation was pulling NINETEEN pictures: the logo twice, a header
   * photograph, a ribbon tail for each section, a little icon beside
   * every summary row, four marketing tiles, three contact icons and a
   * footer curve. Eighteen of them carry no information — the row that
   * says "Valid until 16 Jan 2027" says it in words, and the icon to
   * its left is an ornament.
   *
   * A message that is mostly remote images is read as advertising by
   * every filter there is, and most of those images are blocked by
   * Outlook anyway, so the customer sees the gaps rather than the
   * design. The company's mark stays, because that is identity rather
   * than ornament. The rest goes.
   */
  decorative?: boolean;

  /** The Google review badge, absolute, or "" for the text stars. Resolved
   *  in emailIdentity.ts under the same rule as the strip above: a relative
   *  path in an email resolves against nothing. */
  reviewBadge?: string;

  /**
   * Where the brand artwork is served from, absolute and with no trailing
   * slash — e.g. "https://crm.example.com/brand".
   *
   * EVERY PICTURE IN THE LETTERHEAD HANGS OFF THIS, and "" is a supported
   * answer, not a broken one: with no public address configured the layout
   * renders without its artwork rather than with a page of broken-image
   * icons. The words survive either way, which is the whole reason the
   * letterhead's wording is text and not part of the picture.
   */
  brandBase?: string;
}

/** One line on the summary table. Everything is PRE-FORMATTED: the template
 *  never sees a raw number, so it cannot round or localise differently from
 *  the PDF the same figures were printed on. */
export interface EmailLine {
  desc: string;
  qty: string;
  rate: string;
  total: string;
}

/**
 * The document's own facts.
 *
 * Deliberately narrow, and deliberately strings. NOTHING ABOUT COST, MARGIN
 * OR COMMISSION APPEARS HERE, and nothing may be added: this object is what
 * reaches a customer's inbox. As it happens no such field exists on a line
 * item in this product (see LineItem in domain/tax/types.ts), so there is
 * nothing to strip at the call site — but the shape is the guard if one is
 * ever added.
 */
export interface EmailQuotation {
  /** "Quotation", "Proforma invoice", "Purchase order", "Tax invoice". */
  label: string;
  number: string;
  /** Already formatted for a reader — "24 Aug 2026". */
  date: string;
  /** What the meta row is called: "Valid until" on a quote, "Payment due"
   *  on an invoice. */
  validLabel: string;
  validUntil: string | null;
  items: EmailLine[];
  /** Only the ones that apply; each is [label, formatted amount]. */
  moneyRows: Array<[string, string]>;
  grand: string;
  grandWords: string;
  /** True only for a real quotation. Drives the "this is not an invoice"
   *  line, which would be a lie on a tax invoice. */
  isOffer: boolean;
  /** Where a purchase order should be sent. Grounded in the terms: order
   *  confirmation is subject to receipt of a valid PO. */
  confirmTo?: string;
  /**
   * Print the Arabic beside the English on the fixed furniture.
   *
   * FOLLOWS THE DOCUMENT, never the customer's country. The editor
   * already has a per-document Arabic switch, and a covering email in
   * two languages carrying a PDF in one would look like a mistake in
   * whichever language the reader trusted. One decision, taken once, on
   * the document.
   */
  arabic?: boolean;
}

/**
 * One vendor's line in the "what we supply" block.
 *
 * THE WORDS COME FIRST AND THE LOGO IS THE ADORNMENT, not the other way
 * round. Outlook blocks remote images by default and a great many company
 * mailboxes never turn them on, so a block that said what we sell only in
 * pictures would say nothing at all to the reader who most needs to know.
 * `name` is printed as text beside the logo and is also the image's alt, so
 * the block reads the same either way.
 */
export interface EmailProductGroup {
  /** "Microsoft", "Autodesk", "Adobe" — the vendor, as a reader knows it. */
  name: string;
  /** The heading over the list: "Microsoft 365 & perpetual licensing". */
  heading: string;
  /** What the group is for, in one line above the list. */
  detail: string;
  /**
   * The products themselves, one per line.
   *
   * A LIST, NOT A SENTENCE, because of how this is read: a purchase
   * manager is scanning for the one product they are about to buy, and a
   * run-on line makes them read all of it to find out we do not carry it.
   */
  bullets?: readonly string[];
  /** A commercial fact about the whole group, under its list. */
  note?: string;
  /**
   * The vendor's own brand colour, for the rule down the side.
   *
   * A COLOUR IS NOT AN IMAGE: it is a table cell with a background, so it
   * renders in every client whether or not the reader allows pictures.
   * That is what keeps each panel identifiable when the logo does not
   * load, which is the ordinary case in Outlook.
   */
  accent?: string;
  /**
   * The vendor's own mark, when the company has the artwork on its site.
   *
   * An absolute https URL — a relative path in an email resolves against
   * nothing. Absent is a perfectly good block: the heading and the detail
   * carry it. NOTHING HERE IS EVER DRAWN OR APPROXIMATED; a logo appears
   * only when a real file has been put in `public/brand/`.
   */
  logo?: { src: string; alt: string; width: number } | null;
}

export interface EmailContent {
  /** The greeting and body, as typed by the sender. Plain text; blank lines
   *  separate paragraphs. */
  body: string;
  sender: EmailSender;
  company: EmailCompany;
  /** Named in the closing line so the customer sees what is attached. */
  attachmentName?: string | null;
  /** Absent for a plain covering note; present turns this into the full
   *  document email with a summary, the lines and the next steps. */
  quotation?: EmailQuotation | null;
  /** What we supply, by vendor. Printed under the body — see productsHtml.
   *  Empty or absent prints nothing, which is every email but the profile. */
  products?: readonly EmailProductGroup[] | null;
  /**
   * Why work with us. Printed between the body and the product block, on
   * the profile mail only.
   *
   * THE POINTS ARE THE CALLER'S, never this file's — see highlightsHtml
   * for why a credentials block that invents its own claims costs more
   * than it earns.
   */
  highlights?: { heading?: string; points: ReadonlyArray<{ title: string; line?: string }> } | null;
  /**
   * One line above everything, asking whoever opens this to pass it on if
   * it is not theirs.
   *
   * WHY IT IS AT THE TOP. A mailshot to a company address is read by
   * whoever opens the inbox, who is very often not the person who buys
   * software. At the FOOT of the mail this request reaches only somebody
   * who already read to the end — which is the person who did not need
   * asking. At the top it reaches the one who was about to close it.
   *
   * WHAT IT MUST NOT DO is tell the reader how to treat their own inbox.
   * "Please do not ignore this email" was asked for and is deliberately
   * not here: it instructs a stranger, it is a phrase bulk filters score
   * against, and on a cold introduction it undercuts the credentials
   * below it. The request to forward is useful; the pressure is not.
   */
  forwardNote?: string | null;
  /**
   * A band across the top of the card, for a message that INTRODUCES the
   * company rather than continuing a conversation.
   *
   * Absent on everything else, deliberately. A quotation email opens with
   * "Your quotation is ready" because that is why it was sent; a marketing
   * headline above that would be the company talking over its own
   * customer. This belongs on the profile mail, which is an introduction.
   *
   * NO IMAGE IN IT. A coloured table cell with text renders identically
   * whether or not the reader allows pictures, which a headline set as
   * artwork would not.
   */
  hero?: { eyebrow?: string; headline: string; line?: string } | null;
  /**
   * The one thing the reader is being asked to do.
   *
   * `href` is normally a `mailto:` back to the sender, because replying IS
   * the action: this is a personal message from a named person, and a
   * button that opens a reply is the shortest path to what we want. The
   * same ask is in the body in words, because a styled table cell is a
   * button in most clients and a plain link in the rest.
   */
  callToAction?: { heading: string; lines: readonly string[]; label: string; href: string } | null;
  /**
   * Activation keys handed over with a completed order, and how to redeem
   * them.
   *
   * SET IN MONOSPACE, which is the whole reason this is a field of its own
   * rather than more text in `body`. A customer retyping a licence has to
   * tell 0 from O and 1 from l, and the proportional face the rest of this
   * mail is set in makes those pairs very nearly identical. The body is
   * prose and should stay prose; a credential is not prose.
   *
   * SELECTABLE AS TEXT, never an image. A key the reader cannot copy is a
   * key they will mistype.
   */
  keyBlock?: {
    heading?: string;
    keys: ReadonlyArray<{ product: string; key: string }>;
    /** The sender's own steps. Blank lines split paragraphs, as in body. */
    redemption?: string | null;
  } | null;
  /** Set on a message a MACHINE sends — an armed follow-up, a payment
   *  reminder. It prints the line that says so. A message somebody typed
   *  and sent just now leaves it out, because it would be a lie: see
   *  domain/integrations/automated.ts. */
  automated?: AutomatedKind;
  /**
   * The marketing furniture on a document send: "A Certified Company",
   * "Why Choose TechZoid?", and the technology-partner logo strip.
   *
   * ── OFF BY DEFAULT, AND WHY ──────────────────────────────────────
   *
   * Reported: "make it light version email, as it is going in spam on
   * all customers."
   *
   * A quotation used to leave here as nineteen kilobytes of HTML across
   * twenty-seven nested tables, most of it three bands of marketing
   * artwork, against a plain-text part of one and a half. A filter
   * looking at that sees a newsletter, not a business letter — the
   * picture-to-words ratio, the promotional copy and the logo strip are
   * each ordinary newsletter signals, and a transactional message
   * wearing all three is asking to be sorted as bulk.
   *
   * None of it is information the customer needs. The quotation number,
   * the lines, the tax split, the total, the validity and who to reply
   * to are the message; "Expert Technical Team" beside five icons is
   * not.
   *
   * So it is opt-in. Somebody who wants the full showcase on a
   * particular send can ask for it; the everyday quotation goes out
   * light.
   */
  showcase?: boolean;

  /**
   * A link to the customer's own account, where this document can be
   * read on a page of ours.
   *
   * Asked for: "include a secure link instead of only an attachment."
   *
   * THE ATTACHMENT STAYS. Their accounts department wants the file, and
   * a link that expires is no substitute for a copy they hold. This is
   * the second way in, not a replacement — and it is the friendlier one
   * on a phone, where a two-megabyte PDF is a decision rather than a
   * tap.
   *
   * Minted per send by netlify/functions/account-link.mjs. Absent is
   * normal: no public address configured, or the mint failed, and the
   * message goes out exactly as it used to.
   */
  accountUrl?: string | null;

  /**
   * One sentence saying what this document is in answer to.
   *
   * Asked for: "Add a personalized sentence explaining the prior
   * conversation or request that led to this quotation."
   *
   * ── WHY IT IS WORTH A FIELD OF ITS OWN ───────────────────────────
   *
   * "Please find attached quotation TTPL/Q/2627/0412" is true of every
   * quotation this company has ever sent, which is exactly the problem.
   * A filter sorting mail into bulk is looking for signs that a message
   * was written for one person; a reader deciding whether to open it is
   * doing the same thing with better judgement. "Following your call on
   * Tuesday about the thirty Business Premium seats" answers both at
   * once.
   *
   * TYPED BY A PERSON, NEVER GENERATED. The CRM knows a customer's
   * history and could assemble something from it, and a sentence about
   * a conversation that did not happen is worse than no sentence: the
   * customer notices, and what they learn is that we send machine mail
   * with a human's name at the bottom. The salesperson who had the call
   * writes the line, or there is no line.
   */
  context?: string | null;

  /**
   * Where the "review us on Google" button points.
   *
   * ABSENT MEANS THE BUILT-IN LINK, so every customer email carries the
   * invitation without four call sites having to remember to ask for it.
   * `null` leaves the strip out — which is what the internal mail does,
   * because a digest to our own salesperson has nobody to review us.
   */
  reviewUrl?: string | null;
  /** A festival greeting to open with — see domain/greetings/festive.ts for
   *  when one applies. Absent is the ordinary case, and the sender can
   *  always drop it on the send dialog. */
  greeting?: {
    headline: string;
    line: string;
    /** The artwork, when there is some. An absolute https URL: a relative
     *  path in an email resolves against nothing. `alt` carries the same
     *  words, because Outlook blocks images until the reader asks for
     *  them. */
    banner?: { src: string; width: number; height: number; alt: string } | null;
  } | null;
}

/* The website's transactional palette, so the two systems read as one
   company. NOT the quotation PDF's navy — that is a printed document with
   its own conventions, and copying it here made the email look like a
   screenshot of the attachment. */
const PAGE = "#f6f4f0";   /* page background */
const CARD = "#ffffff";   /* card background */
const INK = "#3f3a33";    /* body text */
const MUTED = "#6b6259";  /* muted text */
const RULE = "#e3ded6";   /* rules and borders */
const HEAD = "#201c18";   /* headings, header rule */
const ACCENT = "#76550a"; /* step markers, emphasis */
const ZEBRA = "#faf9f7";  /* zebra row tint */
/* Kept as an alias so the signature block below reads unchanged; it is the
   heading colour now, not a navy. */
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/* ── THE LETTERHEAD'S OWN COLOURS ────────────────────────────────────
   The navy and orange of the company's printed identity, which is a
   different palette from the warm greys above that set the body copy.
   Kept separate on purpose: the two are not interchangeable, and reusing
   ACCENT here is what made an earlier draft look like two designs. */
const BRAND_NAVY = "#1b3a6e";
const NAVY_DEEP = "#053a6c";   /* the footer band, and the shade the curve resolves to */
const SAFFRON = "#f58220";
const PANEL = "#f3f7fc";
const CREAM = "#fdf0e0";
const LINE = "#dde4ee";

/* The card is wider than the 600px this template used to be. The
   letterhead carries two columns of content beside each other and they do
   not survive being squeezed further; 660 is still inside what every
   client lays out without a horizontal scrollbar. */
const WIDE = 660;
const GUT = 20;
const SPAN = WIDE - GUT * 2;
const SUM_W = 286;
const ABOUT_W = SPAN - 12 - SUM_W;

/* The strip's colours, taken from this email's own palette so it reads as
   part of the message rather than as something bolted on. */
const REVIEW_PALETTE = { accent: ACCENT, ink: INK, muted: MUTED, rule: RULE, tint: ZEBRA };
/* The document palette for the review strip is GONE with the strip
   itself — documents no longer carry one. Removed rather than kept
   unused, so nothing suggests a quotation is a place a review button
   might belong. */

/**
 * Escape text for HTML.
 *
 * Everything variable goes through this. A customer's own company name is
 * not hostile input, but it is not ours either — an ampersand in "Smith &
 * Sons" breaks the markup, and a quotation body is typed by hand into a
 * field that has never been constrained.
 */
/**
 * The Arabic beside an English label, or nothing at all.
 *
 * THE SAME SOURCE THE PDF USES — src/domain/documents/arabicLabels — so a
 * term cannot be said one way on the quotation and another way in the
 * email carrying it, and a term nobody has translated goes English-only
 * in both rather than being guessed at in one.
 *
 * `dir="rtl"` on the span and nothing wider: marking the whole card RTL
 * would flip the money columns, and a right-aligned column of figures
 * beside a left-aligned one is how a total ends up read against the
 * wrong row. The English stays the structure; the Arabic sits beside it.
 */
function arabicBeside(english: string, on: boolean | undefined): string {
  if (!on) return "";
  const ar = arabicLabel(english);
  if (!ar) return "";
  return `<span dir="rtl" style="font-size:0.92em;color:${MUTED};">${escapeHtml(ar)}</span>`;
}

/** The same, for the plain-text alternative: " — <arabic>" or "". */
function arabicAfter(english: string, on: boolean | undefined): string {
  if (!on) return "";
  const ar = arabicLabel(english);
  return ar ? ` \u2014 ${ar}` : "";
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Blank-line-separated text into paragraphs, single newlines into breaks. */
function paragraphs(body: string): string {
  return String(body ?? "")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const withBreaks = escapeHtml(block).replace(/\n/g, "<br />");
      return `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:${INK};">${withBreaks}</p>`;
    })
    .join("");
}

/** A website address as a link, whether or not it was typed with a scheme. */
function websiteLink(website: string): { href: string; label: string } {
  const label = website.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  return { href: /^https?:\/\//i.test(website) ? website : "https://" + website, label };
}

/**
 * The signature block.
 *
 * Kept separate so it can be asserted on its own: this is what carries the
 * sender's name to the customer, and an empty one is worse than none — a
 * signature reading "Best regards," over a blank line looks like a mistake
 * by the person who sent it.
 */
export function signatureHtml(sender: EmailSender, company: EmailCompany): string {
  const rows: string[] = [];

  if (sender.name) {
    rows.push(
      `<div style="font-size:14px;font-weight:700;color:${BRAND_NAVY};">${escapeHtml(sender.name)}</div>`,
    );
  }
  if (company.name) {
    rows.push(
      `<div style="font-size:12px;font-weight:600;color:${INK};margin-top:6px;">${escapeHtml(company.name)}</div>`,
    );
  }

  const contact: string[] = [];
  if (sender.phone) contact.push(`<a href="tel:${escapeHtml(sender.phone.replace(/[^0-9+]/g, ""))}" style="color:${MUTED};text-decoration:none;">${escapeHtml(sender.phone)}</a>`);
  if (sender.email) contact.push(`<a href="mailto:${escapeHtml(sender.email)}" style="color:${MUTED};text-decoration:none;">${escapeHtml(sender.email)}</a>`);
  if (company.website) {
    const { href, label } = websiteLink(company.website);
    contact.push(`<a href="${escapeHtml(href)}" style="color:${MUTED};text-decoration:none;">${escapeHtml(label)}</a>`);
  }
  if (contact.length) {
    rows.push(`<div style="font-size:12px;color:${MUTED};margin-top:4px;">${contact.join(" &nbsp;·&nbsp; ")}</div>`);
  }

  /* Two countries, each labelled. Written out rather than run together, so
     a customer in Dubai can see which number rings where. */
  const places = (company.phones ?? []).filter((p) => p?.number?.trim());
  if (places.length) {
    const line = places
      .map((p) => {
        const dial = escapeHtml(p.number.replace(/[^0-9+]/g, ""));
        const label = p.label?.trim()
          ? `<span style="color:${ACCENT};font-weight:700;">${escapeHtml(p.label.trim().toUpperCase())}</span> `
          : "";
        return `${label}<a href="tel:${dial}" style="color:${MUTED};text-decoration:none;">${escapeHtml(p.number)}</a>`;
      })
      .join(" &nbsp;·&nbsp; ");
    rows.push(`<div style="font-size:12px;color:${MUTED};margin-top:4px;">${line}</div>`);
  }

  /* THE OFFICES, under the numbers that ring in them. Each on its own
     line: an address run together with another address is read as one
     wrong address. */
  for (const office of company.offices ?? []) {
    const address = office?.address?.trim();
    if (!address) continue;
    const label = office.label?.trim()
      ? `<span style="color:${ACCENT};font-weight:700;">${escapeHtml(office.label.trim().toUpperCase())}</span> &nbsp;`
      : "";
    rows.push(
      `<div style="font-size:12px;color:${MUTED};margin-top:3px;line-height:1.5;">${label}${escapeHtml(address)}</div>`,
    );
  }

  /* THE CERTIFICATIONS, AS A SENTENCE.
     They were a row of three badge images here. The marks are genuine and
     they rendered correctly, but three seals of different internal
     proportions sitting under a 600px partner strip never looked like part
     of the signature — and a certification is a claim, which reads better
     stated than drawn. One line of text is also what survives a client
     with pictures off, searchable and selectable, with no file to keep in
     step with anything. */
  const certs = (company.certifications ?? []).filter((c) => String(c ?? "").trim());
  if (certs.length) {
    const list = certs.length > 1
      ? `${certs.slice(0, -1).join(", ")} and ${certs[certs.length - 1]}`
      : certs[0]!;
    rows.push(
      /* Bigger and bold, and in the body ink rather than the muted grey:
         at 11px muted it sat below the addresses and read as one more
         small print line. It is a claim worth making, so it is set like
         one — but still under the name and the company, which are who the
         mail is from. */
      `<div style="font-size:12.5px;font-weight:700;color:${INK};margin-top:9px;line-height:1.5;">`
      + `An ${escapeHtml(list)} certified company</div>`,
    );
  }

  /* What the company sells, in words. Above the strip, because the strip
     says who it partners with and this says what it does with them. */
  if (company.services?.trim()) {
    rows.push(
      `<div style="font-size:12px;color:${MUTED};margin-top:7px;line-height:1.5;">`
      + `${escapeHtml(company.services.trim())}</div>`,
    );
  }

  if (!rows.length && !company.signatureImage?.src) return "";

  /* NO LOGO HERE — IT IS ON THE MASTHEAD. This cell used to repeat the
     company's mark beside the signature, and the only reason it never
     looked like clutter is that it never rendered: it was fed the data URI
     from Settings, which Gmail strips. Now that the mark is served as a
     hosted file and does appear, once at the top of the message is right
     and twice in the same email is a letterhead arguing with itself. The
     strip below carries the partner badges, which is a different job. */

  /* THE STRIP GOES UNDER THE WORDS. Its own row, full width, with the
     alt text carrying the same claims in case the reader's client never
     fetches it. `max-width:100%` is what stops it forcing a phone's mail
     app into a sideways scroll. */
  const strip = company.signatureImage?.src
    ? `<tr>
         <td style="padding-top:14px;">
           <img src="${escapeHtml(company.signatureImage.src)}"
                alt="${escapeHtml(company.signatureImage.alt ?? company.name ?? "")}"
                ${company.signatureImage.width ? `width="${Math.round(company.signatureImage.width)}"` : ""}
                style="display:block;width:100%;max-width:${Math.round(company.signatureImage.width ?? 600)}px;height:auto;border:0;" />
         </td>
       </tr>`
    : "";


  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;border-top:1px solid ${RULE};padding-top:16px;width:100%;">
    <tr>
      <td style="vertical-align:top;">${rows.join("")}</td>
    </tr>
    ${strip}
  </table>`;
}

/** The whole message. */

/* ── the document sections ──────────────────────────────────────────── */

/**
 * The header band.
 *
 * TEXT, not an image. Most clients block remote images by default, and a
 * header that is only a logo arrives as an empty box with the company's
 * name nowhere on the message. A logo may sit beside it, but the words are
 * what always render.
 *
 * SO THE LOGO IS BESIDE THE NAME, NOT INSTEAD OF IT — and it is the
 * wordmark alone, not the full lockup. The company's artwork carries the
 * strapline under the mark; printed whole it would say "Connect,
 * Communicate & Collaborate" twice to a reader with pictures on, and say it
 * zero times to the far larger number who have them off. Cropped to the
 * mark, the picture and the words each do one job. See
 * `public/brand/README.md`.
 *
 * ITS ALT TEXT IS EMPTY, DELIBERATELY. The company's name is set in bold
 * directly beneath it, so alt="TechZoid Technologies Private Limited"
 * printed that name twice in a row to every reader with pictures off —
 * once wrapped over three lines inside the logo's narrow box, then again
 * underneath, which reads as a fault in the email. An image whose content
 * is already in the adjacent text is decorative: an empty alt is what makes
 * a screen reader skip it instead of saying the name twice, and what makes
 * a blocked image collapse to nothing rather than to a stutter. The header
 * then looks exactly as it did before the logo existed, which is the
 * fallback we want.
 */
/**
 * What the company says about itself, beside the figures.
 *
 * HELD HERE RATHER THAN IN SETTINGS because it is design copy, written to
 * fit the panel it sits in, not a field anybody was asked to fill. A
 * company that wants different words changes them here, where their effect
 * on the layout is visible.
 *
 * THE CERTIFICATIONS ARE CLAIMS. They go out on every quotation, so they
 * are stated once, in one place, and are somebody's to check — not derived
 * from a list that might have been edited for another purpose.
 */
const ABOUT_LINE =
  "is a certified IT solutions and services company, helping businesses and government "
  + "organizations modernize, secure and grow through world-class technology solutions.";

const ABOUT_TILES: ReadonlyArray<readonly [string, string]> = [
  ["tile-rocket", "IT Solutions<br>&amp; Licensing"],
  ["tile-cloud", "Cloud &amp;<br>Modern Workplace"],
  ["tile-shield", "Cybersecurity<br>&amp; Compliance"],
  ["tile-gear", "Implementation<br>&amp; Support"],
];

/**
 * What each standard is, for the ones we can caption.
 *
 * THE LIST ITSELF COMES FROM THE COMPANY, not from here: `certifications`
 * is a configured field and a band that ignored it would print whatever
 * this file happened to say, however Settings had been edited. This only
 * supplies the subtitle, and a certification with no entry here prints as
 * its name alone rather than being dropped.
 *
 * The keys must match CERTIFICATIONS in emailIdentity.ts, which is the
 * default list; emailTemplate.test.ts imports both and fails if they drift.
 * Not imported directly because emailIdentity already imports this module,
 * and a value import back would close the cycle.
 */
const STANDARD_CAPTIONS: Readonly<Record<string, string>> = {
  "ISO 9001:2015": "Quality Management System",
  "ISO/IEC 27001:2022": "Information Security<br>Management System",
  "ISO/IEC 20000-1:2018": "IT Service Management System",
};

const REASONS: ReadonlyArray<readonly [string, string]> = [
  ["why-badge", "Authorized &amp;<br>Certified Partner"],
  ["why-shield", "Genuine Products<br>&amp; Reliable Supply"],
  ["why-team", "Expert<br>Technical Team"],
  ["why-handshake", "End-to-End<br>Support"],
  ["why-chart", "Competitive<br>Commercials"],
];

/** One brand file, or "" when there is no public address to serve it from. */
const asset = (company: EmailCompany, file: string): string => {
  const base = String(company.brandBase ?? "").trim().replace(/\/+$/, "");
  return /^https:\/\/[^\s"'<>]+$/i.test(base) ? `${base}/${file}` : "";
};

/** An <img>, or nothing at all — never a broken-image icon. */
const pic = (src: string, w: number, alt = "", extra = ""): string =>
  src
    ? `<img src="${escapeHtml(src)}" width="${w}" alt="${escapeHtml(alt)}" `
      + `style="display:block;width:${w}px;max-width:${w}px;height:auto;border:0;${extra}" />`
    : "";

const iconPic = (company: EmailCompany, name: string, size: number): string =>
  /* Every ornament in the message comes through here. See
     EmailCompany.decorative for why a light message has none. */
  company.decorative === false ? "" : pic(asset(company, `icons/${name}.png`), size);

/** A section label: the solid tab with the angled tail. The tail is an
 *  image because Word draws neither a skew nor a clip-path, and Word is
 *  most of the readers — without it the ribbons come out as plain
 *  rectangles in Outlook. */
function ribbonHtml(company: EmailCompany, text: string, colour: string): string {
  const tail = iconPic(company, colour === BRAND_NAVY ? "tail-navy" : "tail-orange", 11);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 9px;">
    <tr>
      <td bgcolor="${colour}" style="background:${colour};padding:8px 15px;font-size:14px;font-weight:700;color:#ffffff;white-space:nowrap;">${text}</td>
      ${tail ? `<td width="11" style="width:11px;font-size:0;line-height:0;" valign="top">${tail}</td>` : ""}
    </tr>
  </table>`;
}

const VRULE = `<td width="1" style="width:1px;background:${LINE};font-size:0;line-height:0;">&nbsp;</td>`;

/**
 * The letterhead.
 *
 * THE PHOTOGRAPH IS ARTWORK AND THE WORDS ARE WORDS. This was one flat
 * image cropped out of the design, which looked right and could not be
 * edited: changing a line of it meant retouching pixels and matching a
 * font. Only the building is a picture now. Everything that is language is
 * text, so it can be changed from here, and it is still there for the many
 * readers whose client blocks pictures.
 */
/* Exported for netlify/lib/letterhead.test.mjs, which holds the server
   twin of this beside it and fails on any difference. */
export function letterheadHtml(company: EmailCompany): string {
  /* A logo somebody configured wins; the bundled wordmark is the
     fallback. The other way round, a company that set its own would see
     ours on every quotation and have no way to tell why. */
  const mark = pic(company.logo || asset(company, "logo-dark.png"), 178, "");
  /* A stock photograph beside the letter. Decoration, and 150px of
     remote image on a priced offer. */
  const photo = company.decorative === false ? "" : pic(asset(company, "header-photo.png"), 150);
  const strapline = company.tagline?.trim() || "Connect, Communicate &amp; Collaborate";

  return `<tr><td style="padding:14px ${GUT}px 0;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;">
      <tr>
        <td width="246" style="width:246px;" valign="middle">
          ${mark}
          ${company.name ? `<div style="margin-top:5px;font-size:12.5px;font-weight:700;color:#111111;white-space:nowrap;">${escapeHtml(company.name)}</div>` : ""}
          <div style="margin-top:2px;font-size:12px;color:${MUTED};">${strapline}</div>
          <div style="margin-top:6px;width:62px;height:3px;background:${SAFFRON};font-size:0;line-height:0;">&nbsp;</div>
        </td>
        ${VRULE}
        <td style="padding-left:14px;" valign="middle">
          <div style="font-size:17px;font-weight:700;line-height:1.25;color:${BRAND_NAVY};">Your Technology<br>Partner</div>
          <div style="margin-top:6px;width:52px;height:3px;background:${SAFFRON};font-size:0;line-height:0;">&nbsp;</div>
          <div style="margin-top:6px;font-size:12px;color:${MUTED};white-space:nowrap;">Licensing &nbsp;|&nbsp; Cloud &nbsp;|&nbsp; Security &nbsp;|&nbsp; Infrastructure</div>
        </td>
        ${photo ? `<td width="150" style="width:150px;" valign="top" align="right">${photo}</td>` : ""}
      </tr>
    </table>
  </td></tr>`;
}

/** "Your Quotation is Ready", and the letter beside it. */
function headlineHtml(company: EmailCompany, q: EmailQuotation, body: string): string {
  const mark = iconPic(company, "quote-ready", 46);
  return `<tr><td style="padding:18px ${GUT}px 0;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;">
      <tr>
        <td width="310" style="width:310px;padding-right:16px;" valign="middle">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            ${mark ? `<td width="52" style="width:52px;padding-right:12px;" valign="middle">${mark}</td>` : ""}
            <td valign="middle">
              <div style="font-size:23px;font-weight:700;line-height:1.15;color:${BRAND_NAVY};">Your <span style="color:${SAFFRON};">${escapeHtml(q.label)}</span><br>is Ready</div>
              <div style="margin-top:4px;font-size:12px;color:${MUTED};">${escapeHtml(q.label)} No. <strong style="color:${BRAND_NAVY};">${escapeHtml(q.number)}</strong></div>
            </td>
          </tr></table>
        </td>
        ${VRULE}
        <td style="padding-left:16px;" valign="middle">${body}</td>
      </tr>
    </table>
  </td></tr>`;
}

/** The figures a reader opens this to find. */
/** Written once: this exact string is also the key its Arabic is looked up
 *  under, so the sentence and its translation cannot drift apart. */
const OFFER_CAVEAT =
  "This is a quotation, not an invoice. No payment is due on it and no tax is payable until an invoice is raised.";

function quoteSummaryHtml(company: EmailCompany, q: EmailQuotation): string {
  /* The Arabic sits under the English rather than beside it: these cells
     are `white-space:nowrap` so a figure never wraps mid-number, and a
     second word on the same nowrap line would push the amount column off
     a phone. */
  const row = (ic: string, label: string, value: string, arKey = label) => {
    const mark = iconPic(company, ic, 19);
    const ar = arabicBeside(arKey, q.arabic);
    return `<tr>
      ${mark ? `<td width="30" style="width:30px;padding:10px 0 10px 13px;" valign="middle">${mark}</td>` : `<td width="13" style="width:13px;">&nbsp;</td>`}
      <td style="padding:10px 4px;font-size:12.5px;color:${INK};white-space:nowrap;border-bottom:1px solid ${LINE};" valign="middle">${escapeHtml(label)}${ar ? `<br>${ar}` : ""}</td>
      <td style="padding:10px 12px 10px 4px;font-size:12.5px;font-weight:700;color:${INK};text-align:right;white-space:nowrap;border-bottom:1px solid ${LINE};" valign="middle">${escapeHtml(value)}</td>
    </tr>`;
  };
  const coins = iconPic(company, "row-total", 21);

  /* The ribbon names the document, so its Arabic is the document's own
     title — "عرض سعر" for a quotation — taken from the same table the
     PDF's title comes from. */
  const ribbonAr = q.arabic ? arabicLabel(q.label) : "";
  const ribbonSummaryAr = q.arabic ? arabicLabel("Summary") : "";
  /* THE ARABIC IN ITS OWN MARKED SPAN, like every other piece. Left
     unmarked it is an RTL run sitting after a middle dot in a
     left-to-right line, and the dot is neutral — which side of it the
     separator lands on is then up to the client's bidi algorithm rather
     than up to us. A test that checks every Arabic run is marked caught
     this one; the first version of that test did not. */
  const ribbonText = ribbonAr && ribbonSummaryAr
    ? `${escapeHtml(q.label)} Summary &nbsp;·&nbsp; `
      + `<span dir="rtl">${escapeHtml(`${ribbonAr} ${ribbonSummaryAr}`)}</span>`
    : `${escapeHtml(q.label)} Summary`;

  return `${ribbonHtml(company, ribbonText, BRAND_NAVY)}
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${SUM_W}"
         style="width:${SUM_W}px;border:1px solid ${LINE};border-radius:9px;background:${CARD};">
    ${row("row-doc", `${q.label} No.`, q.number, "No.")}
    ${row("row-date", "Date of Issue", q.date)}
    ${q.validUntil ? row("row-valid", q.validLabel, q.validUntil) : ""}
    <tr><td colspan="3" style="padding:9px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;background:${CREAM};border-radius:7px;">
        <tr>
          ${coins ? `<td width="34" style="width:34px;padding:12px 0 12px 11px;" valign="middle">${coins}</td>` : `<td width="11">&nbsp;</td>`}
          <td style="padding:12px 5px;font-size:16px;font-weight:700;color:${BRAND_NAVY};" valign="middle">Total${arabicBeside("Total", q.arabic) ? `<br>${arabicBeside("Total", q.arabic)}` : ""}</td>
          <td style="padding:12px 12px 12px 5px;font-size:15px;font-weight:700;color:${BRAND_NAVY};text-align:right;" valign="middle">${escapeHtml(q.grand)}</td>
        </tr>
        ${/* THE AMOUNT IN WORDS, AND WHAT THIS DOCUMENT IS NOT. Both were
              on the block this card replaced and both have to survive it.
              The figure in words is how a finance team checks a total that
              has been retyped; "not an invoice" is the line that stops a
              quotation being filed as one, paid, or entered as tax
              payable. A better-looking card is not a reason to drop
              either, and nothing else in the message says them. */ ""}
        ${q.grandWords ? `<tr><td colspan="3" style="padding:0 12px 11px;font-size:12px;line-height:1.45;color:${MUTED};">${escapeHtml(q.grandWords)}</td></tr>` : ""}
      </table>
    </td></tr>
    ${q.isOffer ? `<tr><td colspan="3" style="padding:0 12px 12px;font-size:12px;line-height:1.5;color:${MUTED};">
      ${escapeHtml(OFFER_CAVEAT)}
      ${/* THE ONE SENTENCE THAT IS TRANSLATED. It is what stops a
            quotation being filed as an invoice, paid, or entered as tax
            payable — and it protects nobody who cannot read it. A UAE
            finance clerk reading Arabic gets no warning at all from the
            English alone. Its own paragraph, RTL, because a sentence
            reads as a sentence or not at all. */ ""}
      ${q.arabic && arabicLabel(OFFER_CAVEAT)
        ? `<div dir="rtl" style="margin-top:6px;">${escapeHtml(arabicLabel(OFFER_CAVEAT))}</div>` : ""}
    </td></tr>` : ""}
  </table>`;
}

function aboutHtml(company: EmailCompany): string {
  const mark = iconPic(company, "about-building", 34);
  /* TWO BY TWO, NOT FOUR ACROSS. The design runs them in one row, which
     works at the 1200px it is drawn at. In an inbox the panel is barely
     300px wide, and four columns of it gives each label 70px — legible
     only at a size this template does not allow. Two rows keep the words
     and keep them readable. */
  const tile = ([ic, label]: readonly [string, string]) => {
    const t = iconPic(company, ic, 25);
    return `<td width="50%" style="width:50%;padding:10px 4px 4px;text-align:center;" valign="top">
      ${t ? `<div style="margin:0 auto 4px;width:25px;">${t}</div>` : ""}
      <div style="font-size:12px;line-height:1.35;font-weight:700;color:${BRAND_NAVY};">${label}</div>
    </td>`;
  };
  const tiles = [0, 2]
    .map((i) => `<tr>${ABOUT_TILES.slice(i, i + 2).map(tile).join("")}</tr>`)
    .join("");

  return `${ribbonHtml(company, "About " + escapeHtml(shortName(company)), SAFFRON)}
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${ABOUT_W}"
         style="width:${ABOUT_W}px;background:${PANEL};border:1px solid ${LINE};border-radius:9px;">
    <tr><td style="padding:13px 13px 11px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;"><tr>
        ${mark ? `<td width="44" style="width:44px;padding-right:9px;" valign="top">${mark}</td>` : ""}
        <td style="font-size:12.5px;line-height:1.5;color:${INK};" valign="top">
          <strong style="color:${BRAND_NAVY};">${escapeHtml(company.name ?? "")}</strong> ${ABOUT_LINE}
        </td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:0 9px 12px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-top:1px solid ${LINE};">
        ${tiles}
      </table>
    </td></tr>
  </table>`;
}

/** A banded section: a navy block on the left, then items across. */
function bandHtml(company: EmailCompany, block: string, inner: string): string {
  const tail = iconPic(company, "tail-navy", 13);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
         style="width:100%;border:1px solid ${LINE};border-radius:9px;background:${CARD};">
    <tr>
      <td width="118" bgcolor="${BRAND_NAVY}" style="width:118px;background:${BRAND_NAVY};padding:12px 10px 12px 14px;" valign="middle">${block}</td>
      ${tail ? `<td width="13" style="width:13px;font-size:0;line-height:0;" valign="top">${tail}</td>` : ""}
      <td style="padding:8px;" valign="middle">${inner}</td>
    </tr>
  </table>`;
}

function certifiedHtml(company: EmailCompany): string {
  const medal = iconPic(company, "cert-medal", 30);
  const names = (company.certifications ?? []).map((c) => String(c ?? "").trim()).filter(Boolean);
  if (!names.length) return "";

  const items = names.map((name, i) => {
    const sub = STANDARD_CAPTIONS[name] ?? "";
    const globe = iconPic(company, "cert-globe", 22);
    return `${i ? VRULE : ""}
      <td style="padding:4px 5px;" valign="middle">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          ${globe ? `<td width="27" style="width:27px;padding-right:5px;" valign="middle">${globe}</td>` : ""}
          <td valign="middle">
            <div style="font-size:12px;font-weight:700;color:${BRAND_NAVY};line-height:1.25;white-space:nowrap;">${escapeHtml(name)}</div>
${sub ? `<div style="font-size:12px;line-height:1.3;color:${MUTED};padding-top:1px;">${sub}</div>` : ""}
          </td>
        </tr></table>
      </td>`;
  }).join("");

  return bandHtml(
    company,
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
       ${medal ? `<td width="36" style="width:36px;padding-right:8px;" valign="middle">${medal}</td>` : ""}
       <td style="font-size:14px;font-weight:700;line-height:1.25;color:#ffffff;" valign="middle">A Certified Company</td>
     </tr></table>`,
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;"><tr>${items}</tr></table>`,
  );
}

function whyHtml(company: EmailCompany): string {
  const items = REASONS.map(([ic, label], i) => {
    const mark = iconPic(company, ic, 26);
    return `${i ? VRULE : ""}
      <td style="padding:4px 2px;text-align:center;" valign="top">
        ${mark ? `<div style="margin:0 auto 4px;width:26px;">${mark}</div>` : ""}
        <div style="font-size:12px;line-height:1.3;font-weight:700;color:${BRAND_NAVY};">${label}</div>
      </td>`;
  }).join("");

  return bandHtml(
    company,
    `<div style="font-size:15px;font-weight:700;line-height:1.25;color:#ffffff;">Why Choose<br>${escapeHtml(shortName(company))}?</div>`,
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;"><tr>${items}</tr></table>`,
  );
}

/** "TechZoid Technologies Private Limited" is too long for a navy block
 *  two inches wide; the trading name is what the design uses there. */
function shortName(company: EmailCompany): string {
  const full = String(company.name ?? "").trim();
  if (!full) return "us";
  return full.split(/\s+/)[0] || full;
}

/** The partner strip, under a centred heading with rules either side. */
function partnersHtml(company: EmailCompany): string {
  const strip = company.signatureImage?.src;
  if (!strip) return "";
  return `<tr><td style="padding:22px ${GUT}px 0;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;">
      <tr>
        <td style="background:${LINE};height:1px;font-size:0;line-height:0;">&nbsp;</td>
        <td style="padding:0 14px;font-size:17px;font-weight:700;color:${BRAND_NAVY};white-space:nowrap;">Our Technology Partners</td>
        <td style="background:${LINE};height:1px;font-size:0;line-height:0;">&nbsp;</td>
      </tr>
    </table>
    <img src="${escapeHtml(strip)}" width="${SPAN}"
         alt="${escapeHtml(company.signatureImage?.alt ?? "")}"
         style="display:block;width:100%;max-width:${SPAN}px;height:auto;border:0;margin-top:10px;" />
  </td></tr>`;
}

/** Who sent it, and how to reach them. */
function senderBlockHtml(company: EmailCompany, sender: EmailSender): string {
  const line = (ic: string, text: string) => {
    if (!text.trim()) return "";
    const mark = iconPic(company, ic, 14);
    return `<td style="padding:0 9px;" valign="middle">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        ${mark ? `<td style="padding-right:6px;" valign="middle">${mark}</td>` : ""}
        <td style="font-size:12px;color:${MUTED};white-space:nowrap;" valign="middle">${escapeHtml(text)}</td>
      </tr></table>
    </td>`;
  };
  const contacts = [
    line("c-phone", sender.phone ?? ""),
    line("c-mail", sender.email ?? ""),
    line("c-web", company.website ?? ""),
  ].filter(Boolean);

  return `<tr><td style="padding:18px ${GUT}px 16px;">
    <div style="font-size:12.5px;color:${MUTED};">Best regards,</div>
    <div style="margin-top:2px;font-size:17px;font-weight:700;color:${BRAND_NAVY};">${escapeHtml(sender.name ?? "")}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:3px;"><tr>
      <td style="border-left:3px solid ${SAFFRON};padding-left:8px;font-size:12px;line-height:1.5;color:${MUTED};">
        ${escapeHtml(company.name ?? "")}
      </td>
    </tr></table>
    ${contacts.length ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
             style="width:100%;margin-top:13px;border-top:1px solid ${LINE};">
        <tr><td style="padding-top:11px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center">
            <tr>${contacts.join(VRULE)}</tr>
          </table>
        </td></tr>
      </table>` : ""}
  </td></tr>`;
}

/**
 * The navy band, with an office in each column.
 *
 * THE ADDRESSES ARE TEXT, NOT PART OF THE PICTURE. They come from Settings
 * and change when the company moves; baked into the artwork they would be
 * unselectable, uncopyable and wrong the day somebody updates them. Only
 * the wordmark and the curve above are images.
 */
/* Exported for netlify/lib/letterhead.test.mjs, which holds the server
   twin of this beside it and fails on any difference. */
export function footerBandHtml(company: EmailCompany, registration: string): string {
  const curve = company.decorative === false ? "" : asset(company, "footer-curve.png");
  /* THE SECOND COPY OF THE LOGO. The footer band already names the
     company in text directly beneath it; on a light message one mark
     at the top is the identity and this one is a repeat. */
  const mark = company.decorative === false ? ""
    : pic(asset(company, "logo-white.png"), 150, company.name ?? "");

  const FLAG: Record<string, string> = { India: "flag-in", UAE: "flag-ae" };
  const cells = (company.offices ?? []).filter((o) => o.address?.trim()).map((o) => {
    const pin = iconPic(company, "c-pin", 13);
    const flag = FLAG[o.label] ? iconPic(company, FLAG[o.label]!, 20) : "";
    return `<td width="1" style="width:1px;background:${SAFFRON};font-size:0;line-height:0;">&nbsp;</td>
      <td style="padding:0 10px;" valign="middle">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          ${pin ? `<td width="18" style="width:18px;padding:2px 6px 0 0;" valign="top">${pin}</td>` : ""}
          <td valign="top">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
              ${flag ? `<td style="padding-right:6px;" valign="middle">${flag}</td>` : ""}
              <td style="font-size:13px;font-weight:700;color:#ffffff;" valign="middle">${escapeHtml(o.label)} Office</td>
            </tr></table>
            <div style="margin-top:3px;font-size:12px;line-height:1.5;color:#dbe6f5;">${escapeHtml(o.address)}</div>
          </td>
        </tr></table>
      </td>`;
  }).join("");

  return `${curve ? `<tr><td style="font-size:0;line-height:0;">
      <img src="${escapeHtml(curve)}" width="${WIDE}" alt=""
           style="display:block;width:100%;max-width:${WIDE}px;height:auto;border:0;" />
    </td></tr>` : ""}
  <tr><td bgcolor="${NAVY_DEEP}" style="background:${NAVY_DEEP};padding:16px ${GUT}px 18px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;">
      <tr>
        <td width="208" style="width:208px;" valign="middle">
          ${mark}
          ${company.name ? `<div style="margin-top:4px;font-size:12px;line-height:1.4;color:#dbe6f5;">${escapeHtml(company.name)}</div>` : ""}
        </td>
        ${cells}
      </tr>
    </table>
    ${/* THE REGISTRATIONS. They used to sit on the tinted band this
          replaces, and a quotation that states no GSTIN is a quotation a
          customer's accounts team has to ring up about. */ ""}
    ${registration ? `<div style="margin-top:13px;padding-top:11px;border-top:1px solid rgba(255,255,255,.18);font-size:12px;line-height:1.5;color:#c3d4ea;">${registration}</div>` : ""}
  </td></tr>`;
}

/**
 * The line items.
 *
 * A summary, not a reproduction — the PDF is the document and says it
 * better. All four facts are here: description, quantity, unit price and
 * line total.
 *
 * TWO COLUMNS, NOT FOUR, with quantity and unit price on a sub-line under
 * the description. Four columns of lakh-formatted rupees have a min-content
 * width of about 380px — three figures like "23,59,365.75" cannot wrap
 * except mid-digit — so a four-column table overflowed a 320px screen and
 * gave every phone a sideways scrollbar. Media queries cannot rescue it:
 * Gmail and Outlook strip the <style> block they would have to live in.
 * This shape is what commerce email settled on for the same reason, and it
 * loses nothing.
 */
function itemsHtml(q: EmailQuotation): string {
  if (!q.items.length) return "";
  const num = `text-align:right;font-variant-numeric:tabular-nums;`;

  const th = (label: string) => {
    const ar = arabicBeside(label, q.arabic);
    return `${label}${ar ? `<br>${ar}` : ""}`;
  };
  const head = `<tr>
    <th align="left"  style="padding:8px 6px;font-size:12px;font-weight:600;color:${MUTED};border-bottom:1px solid ${RULE};">${th("Item")}</th>
    <th align="right" style="padding:8px 6px;font-size:12px;font-weight:600;color:${MUTED};border-bottom:1px solid ${RULE};${num}">${th("Amount")}</th>
  </tr>`;

  const rows = q.items.map((it, i) => {
    const tint = i % 2 ? ` background:${ZEBRA};` : "";
    /* Quantity and unit price sit under the description, spelled out as
       "25 User x Rs. 18,900.00" — the same two numbers a fourth and third
       column would have carried, in a form that fits a phone. */
    const sub = [it.qty, it.rate].filter(Boolean).map(escapeHtml).join(" &times; ");
    return `<tr>
      <td style="padding:9px 6px;font-size:14px;color:${INK};border-bottom:1px solid ${RULE};${tint}">
        ${escapeHtml(it.desc)}
        ${sub ? `<div style="margin-top:2px;font-size:12px;color:${MUTED};">${sub}</div>` : ""}
      </td>
      <td valign="top" style="padding:9px 6px;font-size:14px;color:${INK};border-bottom:1px solid ${RULE};${num}${tint}">${escapeHtml(it.total)}</td>
    </tr>`;
  }).join("");

  /* Tax is always shown as its own line or lines. A single tax-inclusive
     figure with no split tells a finance team nothing and invites a call. */
  /* Subtotal, VAT, discount — the names of the totals, which is exactly
     what arabicLabels holds. One a UAE admin has renamed in Settings has
     no Arabic and prints English alone, rather than printing the Arabic
     for the name it used to have. */
  const money = q.moneyRows.map(([label, value]) => `<tr>
    <td style="padding:5px 6px;font-size:14px;color:${MUTED};text-align:right;">${escapeHtml(label)}${arabicBeside(label, q.arabic) ? ` ${arabicBeside(label, q.arabic)}` : ""}</td>
    <td style="padding:5px 6px;font-size:14px;color:${INK};${num}">${escapeHtml(value)}</td>
  </tr>`).join("");

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
    style="width:100%;border-collapse:collapse;margin:0 0 20px;">
    ${head}${rows}${money}
    <tr>
      <td style="padding:10px 6px 0;font-size:14px;font-weight:700;color:${HEAD};text-align:right;border-top:2px solid ${HEAD};">Total${arabicBeside("Total", q.arabic) ? ` ${arabicBeside("Total", q.arabic)}` : ""}</td>
      <td style="padding:10px 6px 0;font-size:14px;font-weight:700;color:${HEAD};border-top:2px solid ${HEAD};${num}">${escapeHtml(q.grand)}</td>
    </tr>
  </table>`;
}

/**
 * What happens next.
 *
 * Every step is something this business actually does — step three is the
 * standard term "order confirmation is subject to receipt and acceptance of
 * a valid Purchase Order" (see DOMESTIC_TERMS), not an invention. No
 * response-time promise and no delivery estimate appear here, because
 * neither is a fact this system holds.
 *
 * Numbered in text as well as by position: a step marker carried only by
 * colour or a bullet glyph is lost to a screen reader and to Outlook.
 */
/**
 * "Read it online" — the link beside the attachment.
 *
 * A PLAIN LINK, NOT A BUTTON. A coloured call-to-action button is what
 * advertising looks like; a sentence with a link in it is what a letter
 * looks like, and these messages were being filed as advertising.
 *
 * THE ADDRESS IS SHOWN, not hidden behind "click here". A customer who
 * can see it is on the company's own domain will follow it; one who is
 * asked to click an unnamed link in an email about money, quite
 * rightly, will not.
 */
function accountLinkHtml(url: string): string {
  const href = String(url ?? "").trim();
  if (!/^https:\/\/[^\s"'<>]+$/i.test(href)) return "";

  return `<p style="margin:0 0 20px;font-size:14px;line-height:1.55;color:${INK};">
    You can also read this in your account, along with everything else we have sent you:
    <a href="${escapeHtml(href)}" style="color:${ACCENT};text-decoration:underline;word-break:break-word;">${escapeHtml(href)}</a>
  </p>`;
}

/** The sentence a salesperson wrote about what led to this document. */
function contextHtml(text: string | null | undefined): string {
  const line = String(text ?? "").trim();
  if (!line) return "";
  return `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:${INK};">${escapeHtml(line)}</p>`;
}

function nextStepsHtml(q: EmailQuotation): string {
  const steps = [
    "Review the attached document in full — it carries the complete specification and terms.",
    "Reply to this email with any change you need, and a revised version will be issued.",
    q.confirmTo
      /* An address at a long domain is one unbreakable 280px word. Without
         a break rule it sets the width of the whole message and pushes a
         320px screen into sideways scrolling. */
      ? `To confirm, send your purchase order to <a href="mailto:${escapeHtml(q.confirmTo)}" style="color:${ACCENT};text-decoration:underline;word-break:break-word;">${escapeHtml(q.confirmTo)}</a>.`
      : "To confirm, reply with your purchase order.",
  ];

  const rows = steps.map((text, i) => `<tr>
    <td valign="top" style="padding:0 10px 10px 0;width:24px;font-size:14px;font-weight:700;color:${ACCENT};">${i + 1}.</td>
    <td valign="top" style="padding:0 0 10px;font-size:14px;line-height:1.55;color:${INK};word-break:break-word;">${text}</td>
  </tr>`).join("");

  return `<div style="margin:0 0 20px;">
    <div style="font-size:15px;font-weight:700;color:${HEAD};margin:0 0 10px;">What happens next</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;">${rows}</table>
  </div>`;
}

/**
 * What we supply, by vendor.
 *
 * BUILT TO SURVIVE BLOCKED IMAGES, because that is the ordinary case: a
 * corporate Outlook shows no remote picture until the reader clicks
 * "download pictures", and many never do. So the panel is made of things
 * that always render — the vendor's name, a coloured rule down its side,
 * the heading, and the product list — and the logo sits inside that rather
 * than standing in for it. With pictures off the reader loses the marks and
 * nothing else; with them on, they are the fastest way for a purchase
 * manager to see we deal in what they buy.
 *
 * ONE PANEL PER VENDOR, each its own table. A single table with three rows
 * would be fewer tags and would collapse in Outlook the moment one cell
 * grew taller than its neighbour; separate tables cannot disagree about
 * their own height.
 *
 * WIDTH ON THE TAG, HEIGHT NEVER — the rule the festival banner learned the
 * hard way. Outlook renders through Word and sizes from the width
 * attribute; a height attribute makes a blocked image reserve its whole
 * box, so the reader gets a word of alt text floating in an empty
 * rectangle. Without it the cell collapses to its text.
 *
 * THE LOGOS ARE THE VENDORS' OWN ARTWORK, supplied by the company that
 * holds those relationships, and nothing here is drawn or approximated. A
 * group with no logo configured simply prints its words.
 */
function productsHtml(groups: readonly EmailProductGroup[]): string {
  if (!groups.length) return "";

  const panel = (g: EmailProductGroup, first: boolean): string => {
    const accent = g.accent && /^#[0-9a-f]{3,8}$/i.test(g.accent) ? g.accent : HEAD;

    const mark = g.logo
      ? `<img src="${escapeHtml(g.logo.src)}" alt="${escapeHtml(g.logo.alt)}"
              width="${Math.round(g.logo.width)}"
              style="display:block;width:${Math.round(g.logo.width)}px;max-width:100%;height:auto;border:0;font-size:13px;font-weight:700;color:${accent};" />`
      /* No artwork: the vendor's name in its own colour does the job the
         mark would have done. */
      : `<div style="font-size:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:${accent};">${escapeHtml(g.name)}</div>`;

    const bullets = (g.bullets ?? []).filter((b) => String(b ?? "").trim());
    /* A table of rows rather than <ul>: Outlook indents and bullets a list
       to its own taste, and the taste is a large hanging indent that eats
       the panel's width. A coloured marker cell is the same shape in every
       client. */
    const list = bullets.length
      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:8px 0 0;">
           ${bullets.map((b) => `<tr>
             <td valign="top" width="12" style="width:12px;padding:2px 0 0;font-size:12px;line-height:1.5;color:${accent};">&bull;</td>
             <td style="padding:2px 0 0;font-size:12.5px;line-height:1.5;color:${INK};">${escapeHtml(b)}</td>
           </tr>`).join("")}
         </table>`
      : "";

    const note = g.note?.trim()
      ? `<div style="margin-top:9px;font-size:12px;font-weight:600;color:${accent};">${escapeHtml(g.note.trim())}</div>`
      : "";

    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
                   style="margin:${first ? "0" : "12px"} 0 0;background:${ZEBRA};border:1px solid ${RULE};border-left:4px solid ${accent};">
      <tr>
        <td style="padding:13px 15px 15px;">
          ${mark}
          <div style="margin-top:9px;font-size:14px;font-weight:700;color:${HEAD};">${escapeHtml(g.heading)}</div>
          ${g.detail?.trim() ? `<div style="margin-top:3px;font-size:12.5px;line-height:1.5;color:${MUTED};">${escapeHtml(g.detail.trim())}</div>` : ""}
          ${list}
          ${note}
        </td>
      </tr>
    </table>`;
  };

  return `<div style="margin:4px 0 20px;">
    <div style="margin:0 0 10px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${ACCENT};">
      What we supply
    </div>
    ${groups.map((g, i) => panel(g, i === 0)).join("")}
  </div>`;
}

/**
 * The band across the top, for a message that introduces the company.
 *
 * TEXT ON A COLOUR, never a picture of text. A headline set as artwork is a
 * headline most readers never see, and one that no reader can select, search
 * or have read aloud.
 *
 * The eyebrow is a light warm tone rather than the page's gold accent,
 * which is nearly invisible on this near-black ground. Checked by rendering
 * it and looking, not by trusting the palette.
 */
function heroHtml(hero: NonNullable<EmailContent["hero"]>): string {
  if (!hero.headline?.trim()) return "";
  return `<tr>
    <td style="padding:22px 18px 24px;background:${HEAD};">
      ${hero.eyebrow?.trim()
        ? `<div style="font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#D8B45F;">${escapeHtml(hero.eyebrow.trim())}</div>`
        : ""}
      <div style="margin-top:8px;font-size:22px;font-weight:700;line-height:1.3;color:#ffffff;">${escapeHtml(hero.headline.trim())}</div>
      ${hero.line?.trim()
        ? `<div style="margin-top:10px;font-size:13px;line-height:1.65;color:#D6D0C6;">${escapeHtml(hero.line.trim())}</div>`
        : ""}
    </td>
  </tr>`;
}

/**
 * "If this is not for you, please pass it on."
 *
 * QUIET ON PURPOSE. It is set smaller than the body and in the muted ink,
 * because it is housekeeping rather than the message: a reader who IS the
 * right person should glance past it, and one who is not should find it
 * before they close the mail.
 */
function forwardNoteHtml(note: string | null | undefined): string {
  const text = String(note ?? "").trim();
  if (!text) return "";
  return `<p style="margin:0 0 18px;padding:9px 12px;background:${ZEBRA};border-left:3px solid ${RULE};font-size:12px;line-height:1.6;color:${MUTED};">${escapeHtml(text)}</p>`;
}

/**
 * Why work with us — the credentials block.
 *
 * ── WHY EVERY CLAIM HERE COMES FROM SOMEWHERE ────────────────────────
 *
 * This is the part of an introduction where companies invent things:
 * "15 years of excellence", "500+ satisfied clients", "99% retention". A
 * buyer has read all of them and discounts the whole message accordingly,
 * and a number nobody can produce on request is worse than no number —
 * a procurement officer who asks for the client list and does not get one
 * stops believing the certifications too.
 *
 * So nothing here is written in this file. Each point is supplied by the
 * caller from what the company has actually configured or demonstrably
 * does, and a point with no text simply does not render. The certification
 * marks are the company's own, already held and already printed in the
 * signature and the footer.
 *
 * ── THE SHAPE ────────────────────────────────────────────────────────
 *
 * A TABLE OF ROWS, NOT A GRID. Two columns side by side collapse into
 * unreadable slivers on a phone in every client that does not support
 * media queries — which includes most of them. One point per row reads the
 * same on a 320px screen and a desktop, and that is the whole requirement.
 */
function highlightsHtml(highlights: NonNullable<EmailContent["highlights"]>): string {
  const points = (highlights.points ?? []).filter((pt) => String(pt?.title ?? "").trim());
  if (!points.length) return "";

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
                 style="margin:0 0 20px;border:1px solid ${RULE};border-radius:6px;">
    ${highlights.heading?.trim()
      ? `<tr><td style="padding:14px 18px 2px;">
           <div style="font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:${ACCENT};">${escapeHtml(highlights.heading.trim())}</div>
         </td></tr>`
      : ""}
    ${points.map((pt, i) => `<tr>
      <td style="padding:${i === 0 ? "12px" : "4px"} 18px ${i === points.length - 1 ? "16px" : "4px"};">
        <div style="font-size:14px;font-weight:700;line-height:1.4;color:${HEAD};">${escapeHtml(String(pt.title).trim())}</div>
        ${String(pt.line ?? "").trim()
          ? `<div style="margin-top:3px;font-size:13px;line-height:1.6;color:${INK};">${escapeHtml(String(pt.line).trim())}</div>`
          : ""}
      </td>
    </tr>`).join("")}
  </table>`;
}

/**
 * The one thing the reader is being asked to do.
 *
 * THE BUTTON IS A TABLE CELL WITH A LINK IN IT, not an <a> with padding:
 * Outlook ignores padding on an inline element, so the "button" arrives as
 * underlined text with no shape. A cell with a background and a link filling
 * it is a button everywhere, and still a link where it is not.
 *
 * THE SAME ASK IS IN THE WORDS ABOVE IT. A reader whose client strips the
 * styling, or who is reading the plain-text part, still knows what to do.
 */
function ctaHtml(cta: NonNullable<EmailContent["callToAction"]>): string {
  if (!cta.heading?.trim() && !cta.label?.trim()) return "";
  const href = /^(mailto:|https?:\/\/)/i.test(cta.href ?? "") ? cta.href : "";

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
                 style="margin:0 0 20px;background:#FBF3E6;border:1px solid #EADCC2;border-radius:6px;">
    <tr>
      <td style="padding:16px 18px 18px;">
        ${cta.heading?.trim()
          ? `<div style="font-size:15px;font-weight:700;line-height:1.35;color:${HEAD};">${escapeHtml(cta.heading.trim())}</div>`
          : ""}
        ${cta.lines.filter((l) => String(l ?? "").trim()).map((l) =>
          `<div style="margin-top:7px;font-size:13px;line-height:1.6;color:${INK};">${escapeHtml(String(l).trim())}</div>`).join("")}
        ${href && cta.label?.trim()
          ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;">
               <tr>
                 <td style="background:${ACCENT};border-radius:4px;">
                   <a href="${escapeHtml(href)}"
                      style="display:inline-block;padding:10px 18px;font-size:13px;font-weight:700;color:#ffffff;text-decoration:none;">${escapeHtml(cta.label.trim())}</a>
                 </td>
               </tr>
             </table>`
          : ""}
      </td>
    </tr>
  </table>`;
}

/**
 * The licence block. Bordered, monospace, and above the call to action,
 * because it is the thing the reader opened the mail for.
 */
function keyBlockHtml(block: NonNullable<EmailContent["keyBlock"]>): string {
  const keys = (block.keys ?? []).filter((k) => String(k?.key ?? "").trim());
  if (!keys.length) return "";

  const rows = keys
    .map((k) => {
      const product = escapeHtml(String(k.product ?? "").trim());
      const key = escapeHtml(String(k.key).trim());
      return `<tr>
        ${product ? `<td style="padding:8px 14px 8px 0;font-size:13px;color:${MUTED};white-space:nowrap;">${product}</td>` : ""}
        <td style="padding:8px 0;font-family:Consolas,Menlo,Monaco,'Courier New',monospace;font-size:15px;font-weight:700;color:${INK};letter-spacing:0.5px;word-break:break-all;">${key}</td>
      </tr>`;
    })
    .join("");

  const steps = String(block.redemption ?? "").trim()
    ? `<div style="margin:14px 0 0;padding:14px 0 0;border-top:1px solid #E6E8EC;">
         <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:${INK};">How to redeem</p>
         ${paragraphs(String(block.redemption))}
       </div>`
    : "";

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
                 style="margin:4px 0 20px;border:1px solid #E6E8EC;border-radius:8px;background:#FAFBFC;">
      <tr><td style="padding:16px 18px;">
        <p style="margin:0 0 10px;font-size:13px;font-weight:700;color:${INK};">${escapeHtml(block.heading || "Your activation " + (keys.length === 1 ? "key" : "keys"))}</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">${rows}</table>
        ${steps}
      </td></tr>
    </table>`;
}

export function buildEmailHtml(content: EmailContent): string {
  const { sender } = content;
  const q = content.quotation ?? null;

  /* See EmailContent.showcase. Absent means a light message. */
  const showcase = content.showcase === true;

  /* DERIVED ONCE AND SHADOWING THE REAL ONE, so every helper below —
     all of which already take `company` — gets the right answer without
     a `lite` argument being threaded through twenty signatures. A
     caller that sets `decorative` itself is still obeyed. */
  const company: EmailCompany = showcase || content.company.decorative !== undefined
    ? content.company
    : { ...content.company, decorative: false };

  const addressLine = (company.addressLines ?? []).filter(Boolean).join(", ");

  /* Every registration the company has configured, and nothing invented. */
  const footerFacts = [
    company.phone ? escapeHtml(company.phone) : "",
    company.email ? `<a href="mailto:${escapeHtml(company.email)}" style="color:${MUTED};text-decoration:underline;">${escapeHtml(company.email)}</a>` : "",
    company.website ? (() => { const w = websiteLink(company.website); return `<a href="${escapeHtml(w.href)}" style="color:${MUTED};text-decoration:underline;">${escapeHtml(w.label)}</a>`; })() : "",
  ].filter(Boolean).join(" · ");


  const registration = [
    company.gstin ? "GSTIN " + escapeHtml(company.gstin) : "",
    company.pan ? "PAN " + escapeHtml(company.pan) : "",
    company.cin ? "CIN " + escapeHtml(company.cin) : "",
  ].filter(Boolean).join(" · ");

  const attachmentNote = content.attachmentName
    ? `<p style="margin:0 0 20px;font-size:12px;color:${MUTED};">
         Attached: <span style="color:${INK};">${escapeHtml(content.attachmentName)}</span>
       </p>`
    : "";

  /* NO SEPARATE HEADING ON A DOCUMENT. "Your quotation is ready" used to
     be an <h1> above the letter. The headline block beside the letter now
     sets that exact sentence, in the design's own type — printing both
     said it twice, at two sizes, four lines apart. */
  const heading = "";

  /* ABOVE THE HEADING. A festival greeting belongs at the top of the message
     or it reads as an afterthought.

     ARTWORK WHEN THERE IS ARTWORK, words otherwise. A hosted https image is
     shown by Gmail and Apple Mail and blocked by Outlook until the reader
     asks for it — so the alt text carries the same greeting in full, and
     the plain-text part carries it too. That is the difference between this
     and a base64 image, which Gmail strips outright leaving nothing, and
     it is why the banner is linked rather than embedded.

     WIDTH ON THE TAG, HEIGHT DELIBERATELY NOT. Outlook renders through Word
     and sizes from the width attribute, keeping the drawn proportions. The
     height was there too at first, and a blocked image then reserved its
     full 188px — a reader with images off got one line of alt text floating
     in a white hole the size of the strip, which reads as a broken email.
     Without it the block collapses to the sentence, which is exactly what
     this greeting used to be. */
  const banner = content.greeting?.banner ?? null;
  const greetingHtml = !content.greeting
    ? ""
    : banner
      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 4px;">
           <tr>
             <td align="center">
               <img src="${escapeHtml(banner.src)}" alt="${escapeHtml(banner.alt)}"
                    width="564"
                    style="display:block;width:100%;max-width:564px;height:auto;border:0;border-radius:8px;" />
             </td>
           </tr>
           ${/* A SHORT RULE RATHER THAN A FULL ONE. The artwork ran
                straight into "Dear ...", which read as two things
                stacked rather than one letter. A centred hairline a
                fraction of the width settles the join without drawing a
                line across the page — and it is a table cell with a
                background, not a border, because Outlook renders
                through Word and thins hairline borders away to
                nothing. */ ""}
           <tr>
             <td align="center" style="padding:18px 0 16px;">
               <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="56">
                 <tr><td style="width:56px;height:2px;background:${ACCENT};font-size:0;line-height:0;">&nbsp;</td></tr>
               </table>
             </td>
           </tr>
         </table>`
      : `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"
                style="margin:0 0 18px;background:${ZEBRA};border:1px solid ${RULE};border-radius:6px;">
           <tr>
             <td style="padding:12px 14px;">
               <div style="font-size:14px;font-weight:700;color:${ACCENT};">${escapeHtml(content.greeting.headline)}</div>
               <div style="margin-top:3px;font-size:13px;line-height:1.6;color:${INK};">${escapeHtml(content.greeting.line)}</div>
             </td>
           </tr>
         </table>`;

  /* The outer table is what centres the message in Outlook, which does not
     honour margin:auto on a block element. */
  return `<!doctype html>
<html>
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:0;background:${PAGE};">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${PAGE};padding:24px 8px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${WIDE}"
               style="width:100%;max-width:${WIDE}px;background:${CARD};border:1px solid ${LINE};border-radius:10px;overflow:hidden;font-family:${FONT};">
          ${letterheadHtml(company)}
          ${content.hero ? heroHtml(content.hero) : ""}

          ${/* ON A DOCUMENT, THE LETTER SITS BESIDE THE HEADLINE. The
                greeting and the covering words go in the right-hand
                column, where the design puts them; everything that is not
                a document keeps the single column below. */ ""}
          ${/* The context sentence goes directly under the greeting,
                where the first thing the customer reads is why we are
                writing rather than a document number. */ ""}
          ${q ? headlineHtml(company, q,
              greetingHtml + heading + contextHtml(content.context)
              + forwardNoteHtml(content.forwardNote) + paragraphs(content.body)) : ""}

          ${q ? `<tr><td style="padding:18px ${GUT}px 0;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;">
              <tr>
                <td width="${SUM_W}" style="width:${SUM_W}px;" valign="top">${quoteSummaryHtml(company, q)}</td>
                <td width="12" style="width:12px;font-size:0;line-height:0;">&nbsp;</td>
                <td width="${ABOUT_W}" style="width:${ABOUT_W}px;" valign="top">${aboutHtml(company)}</td>
              </tr>
            </table>
          </td></tr>
          ${showcase ? `<tr><td style="padding:16px ${GUT}px 0;">${certifiedHtml(company)}</td></tr>
          <tr><td style="padding:12px ${GUT}px 0;">${whyHtml(company)}</td></tr>` : ""}` : ""}

          <tr>
            <td style="padding:${q ? "18px" : "22px"} ${GUT}px 4px;">
              ${q ? "" : greetingHtml + heading + contextHtml(content.context) + forwardNoteHtml(content.forwardNote) + paragraphs(content.body)}
              ${q ? itemsHtml(q) : ""}
              ${q ? nextStepsHtml(q) : ""}
              ${q && content.accountUrl ? accountLinkHtml(content.accountUrl) : ""}
              ${content.keyBlock ? keyBlockHtml(content.keyBlock) : ""}
              ${content.highlights ? highlightsHtml(content.highlights) : ""}
              ${productsHtml(content.products ?? [])}
              ${content.callToAction ? ctaHtml(content.callToAction) : ""}
              ${attachmentNote}
              ${/* THE SIGNATURE BLOCK ONLY WHERE THE LETTERHEAD DOES NOT
                    ALREADY CARRY IT. A document send closes with the
                    design's own sign-off further down; repeating the
                    offices and partner strip here would state the whole
                    letterhead twice in one message. */ ""}
              ${q ? "" : signatureHtml(sender, company)}
              ${/* AFTER THE SIGNATURE, not before it. The message ends
                    where the sender's name is; an ask placed above that
                    interrupts what the customer opened the email to read.
                    Below it, it is the last thing they see and the first
                    thing they act on if they are pleased. */ ""}
              ${q ? "" : reviewInviteHtml(content.reviewUrl, REVIEW_PALETTE, escapeHtml, company.reviewBadge)}
            </td>
          </tr>

          ${q && showcase ? partnersHtml(company) : ""}
          ${/* NO REVIEW BUTTON ON A DOCUMENT. Asked for directly: "in
                quotation sender remove google rating section". A
                quotation is a priced offer somebody is about to make a
                purchasing decision on; an ask for a public star rating
                on the same page is both the wrong moment and one more
                promotional link on a message that needs to read as
                business correspondence. The feedback feature asks for
                reviews, where asking is the point. */ ""}
          ${q ? senderBlockHtml(company, sender) : ""}

          ${/* THE COMPANY BAND. On a document it is the design's navy
                footer with an office in each column; otherwise the quieter
                tinted band this template has carried since the renewal
                reminders' shape was adopted.

                NOT REPEATING THE CERTIFICATIONS: they are stated once
                above, and saying it again six lines lower is the same
                claim twice in one message. */ ""}
          ${q ? footerBandHtml(company, registration) : `<tr>
            <td style="border-top:1px solid ${RULE};background:${ZEBRA};padding:16px ${GUT}px;font-size:12px;line-height:1.7;color:${MUTED};">
              ${company.name ? `<div style="font-size:13px;font-weight:700;color:${INK};">${escapeHtml(company.name)}</div>` : ""}
              ${addressLine ? `<div style="padding-top:3px;">${escapeHtml(addressLine)}</div>` : ""}
              ${footerFacts ? `<div style="padding-top:3px;">${footerFacts}</div>` : ""}
              ${registration ? `<div style="padding-top:3px;">${registration}</div>` : ""}
            </td>
          </tr>`}
        </table>

        ${/* AND THE AUTOMATED NOTICE OUTSIDE IT, small and grey, where the
              reminders put it. It is a statement about the message rather
              than part of it, so it does not belong inside the letter. */ ""}
        ${content.automated
          ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;font-family:${FONT};">
               <tr>
                 <td style="padding:12px 18px 0;font-size:12px;line-height:1.6;color:${MUTED};">`
            + escapeHtml(automatedNotice(content.automated, company.name ?? ""))
            + `</td>
               </tr>
             </table>`
          : ""}
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * The same message as plain text.
 *
 * A REAL ALTERNATIVE, not a stripped copy. This is what a customer sees
 * when their client refuses HTML, what a screen reader reaches first, and
 * what appears in the log when mail is misconfigured — so it carries every
 * fact the HTML does: number, dates, the lines, the tax split, the total in
 * figures and words, the next steps and who to reply to.
 */
export function buildEmailText(content: EmailContent): string {
  const { sender, company } = content;
  void content.hero;
  const q = content.quotation ?? null;
  const out: string[] = [];
  /* Widest label is "Date of issue" at 13; 16 leaves room for a longer
     document name without the column jumping. */
  const PAD = 16;

  if (company.name) out.push(company.name.toUpperCase(), "Connect, Communicate & Collaborate", "");

  /* Same place as in the HTML, so the two versions of one email do not
     greet the reader in a different order. */
  if (content.greeting) {
    out.push(content.greeting.headline.toUpperCase(), content.greeting.line, "");
  }

  if (q) out.push(`YOUR ${q.label.toUpperCase()} IS READY`, "");

  /* THE SAME SENTENCE THE HTML OPENS WITH, in the same place. The text
     part is a real alternative, not a summary — see the note on this
     function — and what this message is in answer to is the first thing
     the customer needs. */
  if (String(content.context ?? "").trim()) {
    out.push(String(content.context).trim(), "");
  }

  if (String(content.forwardNote ?? "").trim()) {
    out.push(String(content.forwardNote).trim(), "");
  }
  out.push(String(content.body ?? "").trim());

  /* THE KEY GOES IN THE TEXT PART TOO. A reader whose client shows the
     plain alternative — or whose gateway strips the HTML on the way in —
     must still receive what they paid for. Printed one per line with no
     surrounding punctuation, so a double-click selects the key and
     nothing else. */
  if (content.keyBlock) {
    const keys = (content.keyBlock.keys ?? []).filter((k) => String(k?.key ?? "").trim());
    if (keys.length) {
      out.push(
        "",
        (content.keyBlock.heading || `YOUR ACTIVATION ${keys.length === 1 ? "KEY" : "KEYS"}`).toUpperCase(),
        "-".repeat(56),
      );
      for (const k of keys) {
        const product = String(k.product ?? "").trim();
        if (product) out.push(product + ":");
        out.push(String(k.key).trim());
      }
      out.push("-".repeat(56));
      const steps = String(content.keyBlock.redemption ?? "").trim();
      if (steps) out.push("", "HOW TO REDEEM", steps);
    }
  }

  if (q) {
    out.push(
      "",
      "-".repeat(56),
      /* One pad width for every label, so the column lines up whatever the
         document is called. */
      `${(q.label + " no.").padEnd(PAD)} ${q.number}`,
      `${"Date of issue".padEnd(PAD)} ${q.date}`,
      ...(q.validUntil ? [`${q.validLabel.padEnd(PAD)} ${q.validUntil}`] : []),
      `${"Total".padEnd(PAD)} ${q.grand}`,
      ...(q.grandWords ? [`${" ".repeat(PAD)} ${q.grandWords}`] : []),
      "-".repeat(56),
    );

    if (q.isOffer) {
      out.push(
        "",
        "This is a quotation, not an invoice. No payment is due on it and",
        "no tax is payable until an invoice is raised.",
      );
      /* Unwrapped, on its own line: Arabic is right-to-left and hard
         wrapping it at a guessed column, as the English above is wrapped,
         breaks it in the middle of a phrase. Let the client wrap it. */
      const ar = q.arabic ? arabicLabel(OFFER_CAVEAT) : "";
      if (ar) out.push("", ar);
    }

    if (q.items.length) {
      out.push("", "ITEMS", "");
      /* One block per line rather than aligned columns: a column layout that
         depends on a monospaced font falls apart in every client that does
         not use one, which is most of them. */
      for (const it of q.items) {
        out.push(`  ${it.desc}`, `    ${it.qty} x ${it.rate}  =  ${it.total}`);
      }
    }

    if (q.moneyRows.length) {
      out.push("", ...q.moneyRows.map(
        ([label, value]) => `  ${label}${arabicAfter(label, q.arabic)}: ${value}`,
      ));
    }
    /* THE TEXT ALTERNATIVE GETS IT TOO. It is not a courtesy copy: it is
       what a screen reader reads and what a client with HTML turned off
       shows, and a reader who needs the Arabic is no less likely to be
       one of those. */
    out.push("", `  TOTAL${arabicAfter("Total", q.arabic)}: ${q.grand}`);

    out.push(
      "",
      "WHAT HAPPENS NEXT",
      "",
      "  1. Review the attached document in full - it carries the complete",
      "     specification and terms.",
      "  2. Reply to this email with any change you need, and a revised",
      "     version will be issued.",
      q.confirmTo
        ? `  3. To confirm, send your purchase order to ${q.confirmTo}.`
        : "  3. To confirm, reply with your purchase order.",
    );
  }

  /* The same block as the HTML, in words. The logos and the colour rules
     are the only things this part cannot carry, and neither was ever what
     the block was for — the products were. */
  const hi = content.highlights;
  if (hi && hi.points.length) {
    out.push("", (hi.heading ?? "WHY WORK WITH US").toUpperCase());
    for (const pt of hi.points) {
      if (!String(pt.title ?? "").trim()) continue;
      out.push("", `  ${String(pt.title).trim()}`);
      if (String(pt.line ?? "").trim()) out.push(`  ${String(pt.line).trim()}`);
    }
  }

  const products = content.products ?? [];
  if (products.length) {
    out.push("", "WHAT WE SUPPLY");
    for (const g of products) {
      out.push("", `  ${g.heading.toUpperCase()}`);
      if (g.detail?.trim()) out.push(`  ${g.detail.trim()}`);
      for (const b of g.bullets ?? []) if (String(b).trim()) out.push(`    - ${String(b).trim()}`);
      if (g.note?.trim()) out.push(`  ${g.note.trim()}`);
    }
  }

  const cta = content.callToAction;
  if (cta) {
    out.push("");
    if (cta.heading?.trim()) out.push(cta.heading.trim().toUpperCase());
    for (const l of cta.lines) if (String(l).trim()) out.push("", String(l).trim());
    /* The link in full, because a plain-text reader has no button to press
       and a bare label would be an instruction with nothing behind it. */
    if (cta.href?.trim()) out.push("", `  ${cta.label}: ${cta.href}`);
  }

  if (content.attachmentName) out.push("", "Attached: " + content.attachmentName);

  /* THE LINK SPELLED OUT. A button is no use to a reader whose client
     refuses HTML, and this half is exactly who that reader is. */
  if (String(content.accountUrl ?? "").trim()) {
    out.push(
      "",
      "You can also read this in your account, along with everything else we have sent you:",
      String(content.accountUrl).trim(),
    );
  }

  const sig = [
    sender.name,
    company.name,
    [sender.phone, sender.email].filter(Boolean).join("  |  "),
    company.website ? websiteLink(company.website).label : "",
  ].filter((line): line is string => !!line);

  if (sig.length) out.push("", "--", ...sig);

  const footer = [
    (company.addressLines ?? []).filter(Boolean).join(", "),
    (company.certifications ?? []).filter(Boolean).length
      ? "Certified to " + (company.certifications ?? []).filter(Boolean).join(" | ")
      : "",
    [
      company.gstin ? "GSTIN " + company.gstin : "",
      company.pan ? "PAN " + company.pan : "",
      company.cin ? "CIN " + company.cin : "",
    ].filter(Boolean).join(" | "),
  ].filter(Boolean);

  /* BEFORE THE REGISTRATION FOOTER, where the HTML puts it too: after the
     sender's name, before the small print nobody reads. */
  const review = reviewInviteText(content.reviewUrl);
  if (review) out.push("", review);

  if (footer.length) out.push("", ...footer);

  /* Last, and after the rule that separates the signature: a reader who
     stops at "Regards" has still read the message, and one who checks why
     they got it finds the answer where a footer belongs. */
  if (content.automated) {
    out.push("", automatedNotice(content.automated, company.name ?? ""));
  }

  return out.join("\n");
}
