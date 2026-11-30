import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRODUCT, DEFAULT_TEMPLATE, fill, firstName,
  productFor, renderFeedbackEmail,
} from "./template";

/* Invented throughout. No real customer or contact appears in this file. */

describe("the wording", () => {
  /**
   * THE BUSINESS WROTE THIS, NOT THE CRM. It was supplied word for word,
   * and a review request is the company speaking in its own voice to
   * somebody who already paid them. A tidy-up here — a shorter sentence,
   * a friendlier sign-off — would go out under their name without anyone
   * having agreed to it. This test is what makes that a deliberate act.
   */
  it("IS EXACTLY WHAT WAS SUPPLIED", () => {
    expect(DEFAULT_TEMPLATE.subject).toBe("A quick favour?");
    expect(DEFAULT_TEMPLATE.body).toBe(
      `Hi {Name},

It's been a pleasure supporting {Company} with your {product}.

We're a growing team, and honest feedback from customers like you is what helps other businesses decide who to trust with their software. Would you be willing to leave a short review?

Google: https://g.page/r/CabWioL1kTckEBM/review
Trustpilot: https://www.trustpilot.com/evaluate/techzoidtechnologies.com

A sentence or two about what worked (pricing, speed, support) is more than enough. And if anything could have gone better, just reply here. We'd love to know.

Thank you,
Team TechZoid Technologies`,
    );
  });

  it("carries both review addresses", () => {
    expect(DEFAULT_TEMPLATE.body).toContain("https://g.page/r/CabWioL1kTckEBM/review");
    expect(DEFAULT_TEMPLATE.body).toContain("https://www.trustpilot.com/evaluate/techzoidtechnologies.com");
  });
});

describe("the greeting", () => {
  it("uses the first name only", () => {
    expect(firstName("Pratik Kumar")).toBe("Pratik");
  });

  it("FALLS BACK TO 'there' RATHER THAN GREETING NOBODY", () => {
    /* "Hi ," is the giveaway of a mail merge and the moment a reader stops
       believing a person wrote it. */
    for (const empty of ["", "   ", null, undefined]) {
      expect(firstName(empty)).toBe("there");
    }
  });

  it("treats a bare initial as no name at all", () => {
    /* The CRM holds "R. Menon" as readily as a full name, and "Hi R.,"
       reads worse than not knowing. */
    expect(firstName("R. Menon")).toBe("there");
    expect(firstName("S Kulkarni")).toBe("there");
  });
});

describe("filling the placeholders", () => {
  const fields = { contact: "Priya Nair", company: "Ridgeway Components", product: "Microsoft 365" };

  it("replaces every placeholder, everywhere it appears", () => {
    const out = fill(DEFAULT_TEMPLATE.body, fields);
    expect(out).toContain("Hi Priya,");
    expect(out).toContain("supporting Ridgeway Components with your Microsoft 365.");
    expect(out).not.toMatch(/\{Name\}|\{Company\}|\{product\}/);
  });

  it("NEVER LEAVES A BLANK WHERE A FACT SHOULD BE", () => {
    /* "supporting  with your ." went out of somebody's CRM once and is
       the reason these have defaults rather than empty strings. */
    const out = fill(DEFAULT_TEMPLATE.body, {});
    expect(out).toContain("Hi there,");
    expect(out).toContain("supporting your business with your software licences.");
  });

  it("leaves a placeholder it does not know alone, rather than blanking it", () => {
    /* An Admin may type {Discount} by mistake. Printing nothing hides the
       error; printing it back shows them. */
    expect(fill("Hi {Name}, about {Discount}.", fields)).toBe("Hi Priya, about {Discount}.");
  });
});

describe("the message that gets sent", () => {
  const render = (over = {}) =>
    renderFeedbackEmail(DEFAULT_TEMPLATE, { contact: "Priya Nair", company: "Ridgeway Components", product: "Microsoft 365", ...over });

  it("sends a plain-text alternative as well as HTML", () => {
    const { text, html } = render();
    expect(text).toContain("Hi Priya,");
    expect(html).toContain("Hi Priya,");
  });

  it("TURNS THE REVIEW LINKS INTO BUTTONS, with the addresses intact", () => {
    const { html } = render();
    expect(html).toContain('href="https://g.page/r/CabWioL1kTckEBM/review"');
    expect(html).toContain('href="https://www.trustpilot.com/evaluate/techzoidtechnologies.com"');
    expect(html).toContain("Review us on Google");
    expect(html).toContain("Review us on Trustpilot");
  });

  it("does not leave a bare URL sitting in the HTML as text", () => {
    const { html } = render();
    expect(html).not.toContain("Google: https://");
  });

  it("ESCAPES THE CUSTOMER'S OWN DETAILS", () => {
    /* A company name is typed by a salesperson and goes into an email we
       send on their behalf. Angle brackets in it must not become markup. */
    const { html } = render({ company: "Ridgeway <script>alert(1)</script> Ltd" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("keeps the signature's lines together as one paragraph", () => {
    const { html } = render();
    expect(html).toContain("Thank you,<br />Team TechZoid Technologies");
  });

  it("still makes buttons if an Admin adds a third review site", () => {
    /* The links are matched, not hardcoded, so editing the template in
       Settings does not quietly downgrade it to plain text. */
    const { html } = renderFeedbackEmail(
      { subject: "x", body: "Hi {Name},\n\nGoogle: https://example.invalid/g\nCapterra: https://example.invalid/c" },
      { contact: "Priya Nair" },
    );
    expect(html).toContain("Review us on Capterra");
  });
});

describe("guessing what they bought", () => {
  const doc = (over: Record<string, unknown>) => ({
    customerId: "c1", status: "Accepted", updatedAt: 0,
    items: [{ description: "Microsoft 365 Business Premium" }], ...over,
  });

  it("names the product on the most recent won document", () => {
    expect(productFor("c1", [
      doc({ updatedAt: 1, items: [{ description: "Veeam Backup" }] }),
      doc({ updatedAt: 9, items: [{ description: "Microsoft 365 Business Premium" }] }),
    ])).toBe("Microsoft 365 Business Premium");
  });

  it("IGNORES A QUOTATION THEY NEVER ACCEPTED", () => {
    /* Thanking somebody for supporting them with something they did not
       buy is worse than being vague. */
    expect(productFor("c1", [doc({ status: "Sent" })])).toBe("");
    expect(productFor("c1", [doc({ status: "Draft" })])).toBe("");
  });

  it("ignores another customer's documents", () => {
    expect(productFor("c1", [doc({ customerId: "c2" })])).toBe("");
  });

  it("joins two products and gives up on three", () => {
    /* "your A, B, C, D and E" is not a sentence anybody wants to read
       about themselves; the caller shows the general phrase instead. */
    expect(productFor("c1", [doc({ items: [{ description: "A" }, { description: "B" }] })])).toBe("A and B");
    expect(productFor("c1", [doc({ items: [{ description: "A" }, { description: "B" }, { description: "C" }] })])).toBe("");
  });

  it("falls back to the general phrase when there is nothing to go on", () => {
    expect(productFor("c1", [])).toBe("");
    expect(fill("your {product}", { product: productFor("c1", []) })).toBe(`your ${DEFAULT_PRODUCT}`);
  });
});
