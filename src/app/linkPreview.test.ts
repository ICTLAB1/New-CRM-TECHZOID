import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";

/**
 * What a shared link looks like before anybody clicks it.
 *
 * ASKED FOR: a registration link that looks professional and carries the
 * company logo. Every link this CRM hands out is pasted into WhatsApp or
 * an email — a customer's registration form, a portal link, a supplier's
 * quoting page — and without these tags it arrives as bare text, which
 * reads like something nobody should click.
 *
 * WHATSAPP AND OUTLOOK DO NOT RUN JAVASCRIPT. The card is built from the
 * HTML they are served, so setting it from the app once it has loaded
 * would do nothing at all. That is why this is pinned in index.html
 * rather than in a component.
 */

const HTML = readFileSync(new URL("../../index.html", import.meta.url), "utf8");

describe("the card a shared link shows", () => {
  it("names the company", () => {
    expect(HTML).toMatch(/<meta property="og:title" content="TechZoid Technologies"/);
    expect(HTML).toMatch(/<meta property="og:site_name" content="TechZoid Technologies"/);
  });

  it("CARRIES THE COMPANY'S OWN LOGO, at the size the scrapers want", () => {
    expect(HTML).toMatch(/og:image" content="https:\/\/crm\.ttpldelhi\.com\/brand\/link-card\.png"/);
    expect(HTML).toMatch(/og:image:width" content="1200"/);
    expect(HTML).toMatch(/og:image:height" content="630"/);
    expect(existsSync(new URL("../../public/brand/link-card.png", import.meta.url))).toBe(true);
  });

  it("USES AN ABSOLUTE ADDRESS FOR THE IMAGE", () => {
    /* A relative one resolves against nothing when the scraper fetches
       it, and the card then arrives with an empty box where the logo
       should be. */
    const images = [...HTML.matchAll(/(?:og:image|twitter:image)" content="([^"]+)"/g)].map((m) => m[1]!);
    expect(images.length).toBeGreaterThan(0);
    for (const src of images) expect(src.startsWith("https://")).toBe(true);
  });

  it("asks for the big card rather than a thumbnail", () => {
    expect(HTML).toMatch(/twitter:card" content="summary_large_image"/);
  });

  it("SAYS NOTHING ABOUT ANY CUSTOMER OR DOCUMENT", () => {
    /* One file serves every route, the signed-in CRM included. A
       description naming a customer, a quotation or an invoice would be
       wrong on most links and would leak on some — a preview card is
       fetched by WhatsApp's servers and rendered for whoever can see the
       chat. */
    const described = [...HTML.matchAll(/(?:og:description|twitter:description|name="description")" content="([^"]+)"/g)]
      .map((m) => m[1]!.toLowerCase());
    expect(described.length).toBeGreaterThan(0);
    for (const text of described) {
      for (const leak of ["quotation", "invoice", "customer", "registration", "portal", "price"]) {
        expect(text).not.toContain(leak);
      }
    }
  });
});
