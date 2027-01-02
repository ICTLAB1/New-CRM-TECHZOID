import { describe, expect, it } from "vitest";
import * as client from "./reviewInvite";
/* THE SERVER'S COPY, imported here only because a test can. The bundle
   still never pulls netlify/ into the browser — this file is not shipped,
   and importing it is the one way to prove the two halves agree.
   Untyped on purpose: it is plain JavaScript that the browser build never
   sees, so there is no .d.ts for it and there should not be one. */
// @ts-expect-error — JavaScript module, deliberately untyped. See above.
import * as server from "../../../netlify/lib/reviewInvite.mjs";

const PALETTE = { accent: "#76550a", ink: "#3f3a33", muted: "#6b6259", rule: "#e3ded6", tint: "#faf9f7" };
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

describe("the two copies of the invitation", () => {
  /* ── WHY THIS TEST EXISTS ─────────────────────────────────────────
     Mail is built in the browser for quotations and in Node for the
     reminders, and the two sides deliberately do not import each other.
     So the strip is written twice. Two copies of a customer-facing ask is
     a drift waiting to happen: somebody improves the wording on one side,
     and the same customer gets two different invitations depending on
     which email reached them. */

  it("POINT AT THE SAME PLACE", () => {
    expect(server.REVIEW_URL).toBe(client.REVIEW_URL);
  });

  it("SAY THE SAME WORDS", () => {
    expect(server.REVIEW_HEADING).toBe(client.REVIEW_HEADING);
    expect(server.REVIEW_LINE).toBe(client.REVIEW_LINE);
    expect(server.REVIEW_BUTTON).toBe(client.REVIEW_BUTTON);
  });

  it("RENDER THE SAME HTML, byte for byte", () => {
    /* The strongest form of the check: not "both contain a button" but
       "both produce the same markup", so a style change on one side is
       caught too. */
    expect(server.reviewInviteHtml(client.REVIEW_URL, PALETTE, esc))
      .toBe(client.reviewInviteHtml(client.REVIEW_URL, PALETTE, esc));
  });

  it("RENDER THE SAME HTML WITH THE BADGE TOO", () => {
    /* The badge arrived as a fourth argument, which is exactly the shape of
       change that gets made on one side and forgotten on the other. */
    const badge = "https://crm.example.com/brand/google-review.png";
    expect(server.reviewInviteHtml(client.REVIEW_URL, PALETTE, esc, badge))
      .toBe(client.reviewInviteHtml(client.REVIEW_URL, PALETTE, esc, badge));
  });

  it("name the same badge file", () => {
    expect(server.REVIEW_BADGE_PATH).toBe(client.REVIEW_BADGE_PATH);
  });

  it("render the same plain text", () => {
    expect(server.reviewInviteText(client.REVIEW_URL))
      .toBe(client.reviewInviteText(client.REVIEW_URL));
  });
});

describe("the link it will send people to", () => {
  it("is the review link that was given", () => {
    expect(client.REVIEW_URL).toBe("https://g.page/r/CabWioL1kTckEBM/review");
  });

  it("REFUSES ANYTHING THAT IS NOT AN HTTPS LINK", () => {
    /* This button is on every customer email, so a bad value must produce
       no button rather than a button that goes somewhere unexpected.
       javascript: in particular is why this is a whitelist and not a
       check for the absence of something. */
    for (const bad of [
      "", "   ", null, undefined,
      "javascript:alert(1)",
      "http://g.page/r/x/review",
      "//g.page/r/x/review",
      "data:text/html,<script>",
      'https://g.page/" onmouseover="x',
      "https://g.page/r/x review",
    ]) {
      expect(client.reviewHref(bad), String(bad)).toBe("");
      expect(server.reviewHref(bad), String(bad)).toBe("");
    }
  });

  it("accepts an https link a company configured for itself", () => {
    expect(client.reviewHref("https://g.page/r/OTHER/review")).toBe("https://g.page/r/OTHER/review");
  });
});

describe("whether the strip appears at all", () => {
  it("IS NOT THERE UNLESS SOMEBODY ASKS FOR IT", () => {
    /* ── THIS TEST USED TO SAY THE OPPOSITE ───────────────────────
       It read "IS THERE BY DEFAULT, with the built-in link", and that
       default was the defect. No caller in the CRM ever passed a review
       address, so every quotation, payment receipt and renewal notice
       carried a Google review button pointed at a hard-coded URL that
       nobody had chosen to put there — a promotional call-to-action on
       a financial document, which is one of the things that was sorting
       this company's mail as bulk.

       The one send where a review button does belong — the profile
       mailshot — now asks for it by name, in domain/outreach/
       profileMail.ts, beside the two other defaults it already set
       that way. */
    expect(client.reviewInviteHtml(undefined, PALETTE, esc)).toBe("");
    expect(client.reviewInviteText(undefined)).toBe("");
  });

  it("IS LEFT OUT ENTIRELY when there is no link", () => {
    /* Not an empty bordered box with nothing in it. */
    for (const off of [null, ""]) {
      expect(client.reviewInviteHtml(off, PALETTE, esc), String(off)).toBe("");
      expect(client.reviewInviteText(off), String(off)).toBe("");
    }
  });

  it("IS THERE, in full, when a caller names an address", () => {
    /* The capability is untouched — only the default changed. */
    const html = client.reviewInviteHtml(client.REVIEW_URL, PALETTE, esc);
    expect(html).toContain(client.REVIEW_URL);
    expect(client.reviewInviteText(client.REVIEW_URL)).toContain(client.REVIEW_URL);
  });

  it("a company can switch it off, or point it at its own profile", () => {
    expect(server.reviewUrlFor({ reviewInvite: false })).toBe("");
    expect(server.reviewUrlFor({ reviewUrl: "https://g.page/r/OTHER/review" }))
      .toBe("https://g.page/r/OTHER/review");
    expect(server.reviewUrlFor({})).toBe(server.REVIEW_URL);
    /* A url that is not usable falls back rather than disabling the strip
       silently — the company said they wanted it. */
    expect(server.reviewUrlFor({ reviewUrl: "not-a-url" })).toBe(server.REVIEW_URL);
  });

  it("ONLY `false` TURNS IT OFF, not any falsy settings value", () => {
    /* A half-written settings row must not quietly stop the company
       asking for reviews. */
    for (const v of [undefined, null, 0, "", "false", "no"]) {
      expect(server.reviewUrlFor({ reviewInvite: v }), JSON.stringify(v)).toBe(server.REVIEW_URL);
    }
  });
});

describe("the Google review badge", () => {
  const BADGE = "https://crm.example.com/brand/google-review.png";
  const withBadge = client.reviewInviteHtml(client.REVIEW_URL, PALETTE, esc, BADGE);

  it("is shown when there is an address to serve it from", () => {
    expect(withBadge).toContain(BADGE);
  });

  it("KEEPS THE STARS AS ITS ALT TEXT", () => {
    /* The whole reason the stars were text in the first place is that
       Outlook blocks pictures by default. Swapping them for a picture
       without this would hand a large share of readers an empty box where
       the eye-catching part of the strip used to be. */
    expect(withBadge).toMatch(/alt="★★★★★"/);
  });

  it("FALLS BACK TO THE TEXT STARS WITH NO ADDRESS", () => {
    /* A relative src in an email resolves against nothing, so the choice
       is stars or a broken image. */
    for (const none of [undefined, null, "", "   ", "/brand/google-review.png"]) {
      const html = client.reviewInviteHtml(client.REVIEW_URL, PALETTE, esc, none);
      expect(html, String(none)).toContain("★★★★★");
      expect(html, String(none)).not.toContain("<img");
    }
  });

  it("REFUSES A BADGE THAT IS NOT AN https ADDRESS", () => {
    for (const bad of ["http://x/b.png", "javascript:alert(1)", 'https://x/" onerror="y']) {
      const html = client.reviewInviteHtml(client.REVIEW_URL, PALETTE, esc, bad);
      expect(html, bad).not.toContain("<img");
      expect(html, bad).toContain("★★★★★");
    }
  });

  it("cannot overflow a phone", () => {
    expect(withBadge).toContain("max-width:60%");
  });
});

describe("the button, in Outlook", () => {
  /* ── THE BUG THIS EXISTS FOR ──────────────────────────────────────
     Outlook on Windows renders mail with Word's engine, which ignores
     `display:inline-block` and ignores `padding` on an `<a>`. The button
     was built with both: padding on the anchor, colour on the cell behind
     it. In every other client it was a button. In Outlook the cell shrank
     to the text, and what went out was a cramped dark smear — reported as
     "no google review is going", because that is what it looks like.

     The fix is the standard email button: padding and colour on the `<td>`,
     where Word honours them, and the anchor set to `display:block` so it
     fills the cell it is given. These assertions are written against that
     shape, so putting the padding back on the anchor fails the build. */
  const html = client.reviewInviteHtml(client.REVIEW_URL, PALETTE, esc);
  const cell = /<td[^>]*bgcolor[\s\S]*?<\/td>/.exec(html)?.[0] ?? "";
  const anchor = /<a\s[\s\S]*?>/.exec(cell)?.[0] ?? "";

  it("has a button cell at all", () => {
    expect(cell, "no <td bgcolor=…> in the strip").not.toBe("");
    expect(anchor, "no <a> inside the button cell").not.toBe("");
  });

  it("PUTS THE PADDING ON THE CELL, WHERE WORD HONOURS IT", () => {
    expect(cell.slice(0, cell.indexOf("<a"))).toMatch(/padding:\s*\d/);
    expect(anchor, "padding is back on the anchor").not.toMatch(/padding:/);
  });

  it("NAMES THE COLOUR AS AN ATTRIBUTE, NOT ONLY IN CSS", () => {
    /* `bgcolor` is what survives a client that drops the style attribute.
       Without it the cell can come out white — and the label is white
       text, so the button does not look broken, it looks absent. */
    expect(cell).toMatch(new RegExp(`bgcolor="${PALETTE.accent}"`));
  });

  it("MAKES THE LINK FILL THE CELL", () => {
    /* `inline-block` is the half of the old markup Word ignores outright;
       `block` is honoured, and is what stops the clickable area being just
       the glyphs. */
    expect(anchor).toMatch(/display:\s*block/);
    expect(anchor).not.toMatch(/inline-block/);
  });

  it("names a font, because Word's default is not the body's", () => {
    expect(anchor).toMatch(/font-family:/);
  });
});

describe("what it must never say", () => {
  it("DOES NOT ASK FOR FIVE STARS OR OFFER ANYTHING FOR A REVIEW", () => {
    /* Google removes incentivised and solicited-positive reviews, and a
       business caught doing it loses the honest ones with them. The stars
       are decoration; the words ask for an opinion, not a good one. */
    const words = `${client.REVIEW_HEADING} ${client.REVIEW_LINE} ${client.REVIEW_BUTTON}`.toLowerCase();
    for (const bad of ["5 star", "five star", "discount", "voucher", "free", "gift", "positive", "good review"]) {
      expect(words, `the invitation says "${bad}"`).not.toContain(bad);
    }
  });

  it("escapes what it is given rather than trusting it", () => {
    const html = client.reviewInviteHtml('https://g.page/r/x/review', PALETTE, esc);
    expect(html).toContain("https://g.page/r/x/review");
    expect(html).not.toContain("<script");
  });
});

describe("the one link, everywhere it appears", () => {
  it("IS THE SAME LINK THE FEEDBACK TEMPLATE ALREADY ASKED FOR", async () => {
    /* The review link was already in the codebase before this strip
       existed — spelled out in the default feedback template. Two copies
       of a URL is two things to change when a Google profile moves, and
       the one that gets missed sends customers to a page that is not
       ours. The template now interpolates the constant; this proves it. */
    const { DEFAULT_TEMPLATE } = await import("../feedback/template");
    expect(DEFAULT_TEMPLATE.body).toContain(client.REVIEW_URL);
    /* And no second hardcoded copy crept back in beside it. */
    const copies = DEFAULT_TEMPLATE.body.match(/https:\/\/g\.page\/[^\s]+/g) ?? [];
    expect(copies).toEqual([client.REVIEW_URL]);
  });
});
