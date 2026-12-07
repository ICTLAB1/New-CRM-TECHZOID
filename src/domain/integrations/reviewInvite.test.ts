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
  it("IS THERE BY DEFAULT, with the built-in link", () => {
    expect(client.reviewInviteHtml(undefined, PALETTE, esc)).toContain(client.REVIEW_URL);
    expect(client.reviewInviteText(undefined)).toContain(client.REVIEW_URL);
  });

  it("IS LEFT OUT ENTIRELY when there is no link", () => {
    /* Not an empty bordered box with nothing in it. */
    for (const off of [null, ""]) {
      expect(client.reviewInviteHtml(off, PALETTE, esc), String(off)).toBe("");
      expect(client.reviewInviteText(off), String(off)).toBe("");
    }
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
