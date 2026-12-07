import { describe, expect, it } from "vitest";
import {
  asset, footerBandHtml, letterheadCompany, letterheadHtml, registrationLine,
} from "./letterhead.mjs";
import {
  footerBandHtml as tsFooterBandHtml, letterheadHtml as tsLetterheadHtml,
} from "../../src/domain/integrations/emailTemplate";
import { emailCompanyFrom } from "../../src/domain/integrations/emailIdentity";

/**
 * The letterhead, held against the one the browser renders.
 *
 * ── WHAT THIS FILE IS REALLY FOR ─────────────────────────────────────
 *
 * The quotation email is built in TypeScript in the browser; the renewal
 * and payment reminders are built in plain JavaScript by a scheduled
 * function, and cannot import it. So the letterhead exists twice.
 *
 * A customer gets a quotation, and weeks later a renewal reminder about
 * the same licences. On two different letterheads that is the company
 * looking like two companies — and a second copy that nothing compares
 * will be the wrong one inside a month, because the next person to
 * restyle the quotation will not know this file exists.
 *
 * So the two are rendered here against the same company and compared
 * character for character. If they ever differ, this fails and names the
 * difference. That is the whole point of the file; the rest is detail.
 */

const SETTINGS = {
  company: {
    name: "TechZoid Technologies Private Limited",
    tagline: "Connect, Communicate &amp; Collaborate",
    website: "www.techzoidtechnologies.com",
    email: "sales@techzoidtechnologies.com",
    phone: "+91 11 4703 4703",
    address: "407, 4th Floor, Pearl Business Park, Netaji Subhash Place, Pitampura",
    city: "New Delhi",
    state: "Delhi",
    pincode: "110034",
    gstin: "07AAGCT9158R1Z0",
    pan: "AAGCT9158R",
    cin: "U72900DL2016PTC302635",
  },
  uaeOffice: { address: "C-1, 1F - SF2571, Free Zone C1 Building,\nAjman, UAE" },
};

const ORIGIN = "https://crm.example.com";

/**
 * Compared with runs of whitespace collapsed.
 *
 * Whitespace between tags is not rendered by any mail client, and the two
 * copies carry their explanatory comments in different places — the
 * TypeScript one interpolates a comment where this one puts a line above
 * the code. Every rendered character is still compared: tag names,
 * attributes, colours, widths and text all have to match exactly.
 */
const flat = (html) => String(html).replace(/\s+/g, " ").trim();

const both = (settings = SETTINGS, origin = ORIGIN) => ({
  mine: letterheadCompany(settings, origin),
  theirs: emailCompanyFrom(settings, { origin }),
});

describe("the server's letterhead and the browser's", () => {
  it("ARE THE SAME LETTERHEAD, CHARACTER FOR CHARACTER", () => {
    const { mine, theirs } = both();
    expect(flat(letterheadHtml(mine))).toBe(flat(tsLetterheadHtml(theirs)));
  });

  it("ARE THE SAME FOOTER BAND", () => {
    const { mine, theirs } = both();
    const reg = registrationLine(mine);
    expect(flat(footerBandHtml(mine, reg))).toBe(flat(tsFooterBandHtml(theirs, reg)));
  });

  it("agree with no UAE office configured", () => {
    /* Both offices or neither: one lone labelled address reads as though
       the other has closed, and the two copies have to agree about it. */
    const settings = { ...SETTINGS, uaeOffice: {} };
    const { mine, theirs } = both(settings);
    expect(flat(footerBandHtml(mine, ""))).toBe(flat(tsFooterBandHtml(theirs, "")));
  });

  it("agree with no public origin, where there is no artwork at all", () => {
    /* A mail client has no page to resolve a relative path against, so
       with no origin the layout renders as text rather than as a page of
       broken-image icons. Both copies have to make that same choice. */
    const { mine, theirs } = both(SETTINGS, "");
    expect(asset(mine, "logo-dark.png")).toBe("");
    expect(flat(letterheadHtml(mine))).toBe(flat(tsLetterheadHtml(theirs)));
    expect(letterheadHtml(mine)).not.toContain("<img");
  });

  it("agree when the company has set its own hosted logo", () => {
    const settings = {
      ...SETTINGS,
      company: { ...SETTINGS.company, logo: "https://cdn.example.com/mark.png" },
    };
    const { mine, theirs } = both(settings);
    expect(letterheadHtml(mine)).toContain("https://cdn.example.com/mark.png");
    expect(flat(letterheadHtml(mine))).toBe(flat(tsLetterheadHtml(theirs)));
  });
});

describe("what the server copy reads out of settings", () => {
  it("NEVER CARRIES THE UPLOADED LOGO", () => {
    /* It is stored as a data: URI, which is right for the PDF and which
       Gmail strips outright. Carrying it here would put a broken image at
       the top of every reminder, so the hosted wordmark is used instead
       — and with no origin to host it, no logo at all. */
    const settings = {
      ...SETTINGS,
      company: { ...SETTINGS.company, logo: "data:image/png;base64,AAAA" },
    };
    expect(letterheadCompany(settings, ORIGIN).logo)
      .toBe("https://crm.example.com/brand/company-logo.png");
    expect(letterheadCompany(settings, "").logo).toBe("");
  });

  it("flattens the UAE address onto one line", () => {
    const uae = letterheadCompany(SETTINGS, ORIGIN).offices?.[1]?.address;
    expect(uae).not.toContain("\n");
    expect(uae).toContain("Free Zone C1 Building");
    expect(uae).toMatch(/Ajman, UAE$/);
  });

  it("refuses a plain-http origin rather than linking artwork a client will not load", () => {
    expect(letterheadCompany(SETTINGS, "http://crm.example.com").brandBase).toBe("");
  });

  it("states all three registrations", () => {
    const line = registrationLine(letterheadCompany(SETTINGS, ORIGIN));
    for (const want of ["07AAGCT9158R1Z0", "AAGCT9158R", "U72900DL2016PTC302635"]) {
      expect(line).toContain(want);
    }
  });
});
