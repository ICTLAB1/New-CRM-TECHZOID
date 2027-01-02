import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  buildEmailHtml, buildEmailText,
  type EmailContent, type EmailQuotation,
} from "./emailTemplate";
import { messageShape, shouting, spamPhrases, subjectProblems, visibleText } from "./spamSignals";
import type { SpamFlag } from "./spamSignals";

/**
 * The spam audit, run on the real outbound mail rather than on examples.
 *
 * Asked for: "also, check all spam keywords."
 *
 * A check done once is true once, so this is the check, kept. If somebody
 * writes "Best price guaranteed — click here!" into a follow-up template
 * next March, this file fails before it reaches a customer.
 */

const QUOTE: EmailQuotation = {
  label: "quotation",
  number: "TTPL/Q/2627/0412",
  date: "2 Jan 2027",
  validLabel: "Valid until",
  validUntil: "16 Jan 2027",
  items: [{
    desc: "Microsoft 365 Business Premium",
    qty: "25 Nos.", rate: "Rs. 1,800.00", total: "Rs. 45,000.00",
  }],
  moneyRows: [["Taxable value", "Rs. 45,000.00"], ["CGST", "Rs. 4,050.00"], ["SGST", "Rs. 4,050.00"]],
  grand: "Rs. 53,100.00",
  grandWords: "Fifty Three Thousand One Hundred Rupees Only",
  isOffer: true,
  confirmTo: "sales@techzoidtechnologies.com",
} as EmailQuotation;

const content = (over: Partial<EmailContent> = {}): EmailContent => ({
  body: "Dear Rajesh Kumar,\n\nPlease find attached quotation TTPL/Q/2627/0412, dated 2 Jan 2027.\n\n"
    + "The headline figures are below and the attached document carries the full specification and terms.\n\n"
    + "Best regards,\nPriyanshi Sharma",
  sender: { name: "Priyanshi Sharma", email: "priyanshi@techzoidtechnologies.com", phone: "+91 98100 12345" },
  company: {
    name: "TechZoid Technologies Private Limited",
    gstin: "07AAGCT9158R1Z0", pan: "AAGCT9158R", cin: "U72900DL2016PTC302635",
    website: "www.techzoidtechnologies.com", email: "sales@techzoidtechnologies.com",
    phone: "+91 11 4567 8900",
    addressLines: ["B-12, Sector 5", "New Delhi 110001"],
    signatureImage: { src: "https://crm.ttpldelhi.com/brand/partners.png", alt: "Technology partners" },
    reviewBadge: "https://crm.ttpldelhi.com/brand/google-review.png",
    brandBase: "https://crm.ttpldelhi.com",
  },
  quotation: QUOTE,
  attachmentName: "TTPL-Q-2627-0412.pdf",
  ...over,
} as EmailContent);

const high = (flags: SpamFlag[]): SpamFlag[] => flags.filter((f) => f.weight === "high");

describe("the quotation email, as it actually goes out", () => {
  const c = content();
  const html = buildEmailHtml(c);
  const text = buildEmailText(c);

  it("carries no advertising phrase a filter reacts to", () => {
    const flags = spamPhrases(visibleText(html));
    expect(flags.map((f) => `${f.found} — ${f.why}`)).toEqual([]);
  });

  it("says the same in its plain-text part, and that part is not a stub", () => {
    expect(spamPhrases(text)).toEqual([]);
    /* A real alternative, not three lines and a link. */
    expect(text).toContain("TTPL/Q/2627/0412");
    expect(text).toContain("Rs. 53,100.00");
  });

  it("is shaped like correspondence, not like a newsletter", () => {
    const shape = messageShape(html, text);
    expect(shape.problems.map((p) => `${p.found} — ${p.why}`)).toEqual([]);
  });

  it("carries the company's mark and not one picture more", () => {
    /* NINETEEN, before this. The logo twice, a header photograph, a
       ribbon tail per section, an icon beside every summary row, four
       marketing tiles, three contact icons and a footer curve. Exactly
       one of them carried information: the company's mark. The rest
       were ornaments on a priced offer — blocked by Outlook anyway, so
       the customer saw the gaps rather than the design. */
    expect(messageShape(html, text).images).toBe(1);
    expect(html).toContain("logo-dark.png");
    for (const ornament of [
      "header-photo.png", "footer-curve.png", "logo-white.png",
      "icons/tail-navy.png", "icons/row-total.png", "icons/tile-cloud.png",
      "icons/c-phone.png", "icons/quote-ready.png",
    ]) expect(html).not.toContain(ornament);
  });

  it("no longer asks for a Google review", () => {
    /* "in quotation sender remove google rating section" */
    const words = visibleText(html).toLowerCase();
    expect(words).not.toContain("review us on google");
    expect(words).not.toContain("how did we do");
    expect(html).not.toContain("g.page");
    expect(text.toLowerCase()).not.toContain("review us on google");
  });

  it("no longer carries the marketing bands", () => {
    const words = visibleText(html);
    expect(words).not.toContain("Why Choose");
    expect(words).not.toContain("Our Technology Partners");
    expect(words).not.toContain("A Certified Company");
  });

  it("still carries everything the customer actually needs", () => {
    const words = visibleText(html);
    /* Lighter must not mean poorer. */
    for (const fact of [
      "TTPL/Q/2627/0412", "Microsoft 365 Business Premium",
      "Rs. 53,100.00", "16 Jan 2027",
      "TechZoid Technologies Private Limited", "07AAGCT9158R1Z0",
      "Priyanshi Sharma",
    ]) expect(words).toContain(fact);
  });

  it("puts the bands back when somebody deliberately asks for them", () => {
    const loud = buildEmailHtml(content({ showcase: true } as Partial<EmailContent>));
    expect(visibleText(loud)).toContain("Why Choose");
    /* And even then, never the review button on a document. */
    expect(visibleText(loud).toLowerCase()).not.toContain("review us on google");
  });
});

describe("subject lines", () => {
  it("passes the one the CRM actually sends", () => {
    expect(subjectProblems("Quotation TTPL/Q/2627/0412 from TechZoid Technologies")).toEqual([]);
  });

  it("catches the ones somebody might be tempted to write", () => {
    expect(high(subjectProblems("URGENT: act now!!"))).not.toHaveLength(0);
    expect(high(subjectProblems("Re: your order"))).not.toHaveLength(0);
    expect(high(subjectProblems("BEST PRICE GUARANTEED ON ALL LICENCES"))).not.toHaveLength(0);
  });

  it("does not flag the trade's ordinary vocabulary", () => {
    /* The checker is worthless if it cries at a quotation. */
    for (const ok of [
      "Quotation TTPL/Q/2627/0412",
      "Proforma invoice TTPL/P/2627/0118",
      "Your Microsoft 365 renewal is due on 12 Feb 2027",
      "Payment received — receipt TTPL/R/2627/0090",
      "Price revision for Adobe Creative Cloud from 1 Feb",
    ]) expect(subjectProblems(ok)).toEqual([]);
  });
});

describe("the judgement calls this checker makes", () => {
  it("does not mistake GSTIN, PAN and CIN for shouting", () => {
    expect(shouting("GSTIN 07AAGCT9158R1Z0 · PAN AAGCT9158R · CIN U72900DL2016PTC302635")).toBe(false);
    expect(shouting("INR")).toBe(false);
  });

  it("does catch actual shouting", () => {
    expect(shouting("BUY YOUR LICENCES FROM US TODAY AND SAVE MONEY")).toBe(true);
  });

  it("allows the words a reseller cannot do business without", () => {
    /* Every one of these appears on a legitimate quotation. A list that
       banned them would be switched off inside a week. */
    for (const ordinary of [
      "Our price for this configuration is Rs. 45,000.",
      "The offer is valid until 16 January 2027.",
      "A discount of 4% has been applied to the list price.",
      "Toll-free support is included for the first year.",
      "Please confirm the order by email.",
      "This licence is free of annual maintenance charges.",
    ]) expect(spamPhrases(ordinary)).toEqual([]);
  });

  it("catches the constructions, not the nouns", () => {
    expect(high(spamPhrases("Best price guaranteed, click here!"))).not.toHaveLength(0);
    expect(high(spamPhrases("Act now — limited time only"))).not.toHaveLength(0);
    expect(high(spamPhrases("Dear Customer, you have won"))).not.toHaveLength(0);
    expect(high(spamPhrases("100% free, risk-free, no credit check"))).not.toHaveLength(0);
  });
});

describe("every piece of customer-facing copy in the repository", () => {
  /* The templates a salesperson never edits, which therefore go to
     everybody exactly as written here. */
  const FILES = [
    "./emailTemplate.ts",
    "./reviewInvite.ts",
    "../outreach/templates.ts",
    "../../features/quotations/DocumentActions.tsx",
  ];

  for (const file of FILES) {
    it(`is clean in ${file.replace(/^\.\.?\//, "")}`, () => {
      /* COMMENTS STRIPPED FIRST. The first run of this test flagged
         "limited time" in outreach/templates.ts — inside a comment that
         reads 'no urgency — "limited time", "act now"', which is the
         author documenting this very rule. A checker that cannot tell
         copy from a note about copy cries wolf on its own principles. */
      const src = readFileSync(new URL(file, import.meta.url), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/^\s*\/\/.*$/gm, " ");
      /* Only what is inside quotes — a regular expression in the spam
         checker itself is not copy, and neither is a variable name. */
      const strings = (src.match(/"[^"\n]{12,}"|'[^'\n]{12,}'|`[^`]{12,}`/g) ?? []).join("\n");
      const flags = high(spamPhrases(strings));
      expect(flags.map((f) => `${f.found} — ${f.why}`)).toEqual([]);
    });
  }
});

describe("the two things added to make it read as a letter", () => {
  it("carries a secure link to the customer's account, beside the attachment", () => {
    /* "Send the quotation from a monitored corporate mailbox and include
       a secure link instead of only an attachment." The attachment is
       NOT removed — their accounts department wants the file. */
    const url = "https://crm.ttpldelhi.com/p/aB3xK9_pQ7mZ2rLt5vW8yE1nC4sD6fG0hJ";
    const c = content({ accountUrl: url } as Partial<EmailContent>);
    const html = buildEmailHtml(c);

    expect(html).toContain(url);
    /* Spelled out in the text half too: a button is no use to a client
       that refuses HTML, and that reader is exactly who this half is. */
    expect(buildEmailText(c)).toContain(url);
    /* Still an attachment. */
    expect(visibleText(html)).toContain("TTPL-Q-2627-0412.pdf");
  });

  it("shows the address rather than hiding it behind a command to click", () => {
    const url = "https://crm.ttpldelhi.com/p/aB3xK9_pQ7mZ2rLt5vW8yE1nC4sD6fG0hJ";
    const html = buildEmailHtml(content({ accountUrl: url } as Partial<EmailContent>));
    expect(visibleText(html)).toContain(url);
    expect(spamPhrases(visibleText(html))).toEqual([]);
  });

  it("adds no link at all when none was minted", () => {
    /* No public address configured, or the mint failed. The message goes
       out exactly as it used to rather than carrying a broken link. */
    for (const none of [null, undefined, ""]) {
      const html = buildEmailHtml(content({ accountUrl: none } as Partial<EmailContent>));
      expect(html, String(none)).not.toContain("read this in your account");
    }
  });

  it("opens with the sentence saying what this is in answer to", () => {
    const line = "Following your call on Tuesday about the 30 Business Premium seats.";
    const c = content({ context: line } as Partial<EmailContent>);

    expect(visibleText(buildEmailHtml(c))).toContain(line);
    expect(buildEmailText(c)).toContain(line);
  });

  it("says nothing when the salesperson wrote nothing", () => {
    /* Never generated from the customer's history. A sentence about a
       conversation that did not happen is worse than no sentence. */
    const plain = buildEmailHtml(content());
    expect(plain).toBe(buildEmailHtml(content({ context: null } as Partial<EmailContent>)));
    expect(plain).toBe(buildEmailHtml(content({ context: "   " } as Partial<EmailContent>)));
  });

  it("escapes what was typed, like every other field", () => {
    const html = buildEmailHtml(content({ context: 'Re: <script>alert(1)</script> "quote"' } as Partial<EmailContent>));
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
