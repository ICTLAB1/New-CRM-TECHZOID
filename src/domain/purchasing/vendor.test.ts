import { describe, expect, it } from "vitest";
import {
  blankVendor, canBeAsked, quoteRecipients, suggestVendors, vendorLabel, vendorNamesFound,
  type Vendor,
} from "./vendor";

const vendor = (p: Partial<Vendor>): Vendor => ({ ...blankVendor("u1", p.id ?? "v"), ...p });

const withContact = (p: Partial<Vendor>, email = "sales@example.com", forQuotes?: boolean): Vendor =>
  vendor({ ...p, contacts: [{ id: "c1", name: "Sales", email, forQuotes }] });

describe("who a requirement is sent to", () => {
  it("uses the contacts marked for quotes", () => {
    const v = vendor({
      contacts: [
        { id: "c1", name: "Accounts", email: "accounts@x.com" },
        { id: "c2", name: "Sales", email: "sales@x.com", forQuotes: true },
      ],
    });
    expect(quoteRecipients(v).map((c) => c.email)).toEqual(["sales@x.com"]);
  });

  it("FALLS BACK TO EVERY CONTACT WITH AN EMAIL when nobody is marked", () => {
    /* One contact and nobody ticked is the normal case. Refusing to send
       would be pedantry about a box the buyer did not know existed. */
    const v = vendor({ contacts: [{ id: "c1", name: "Sales", email: "sales@x.com" }] });
    expect(quoteRecipients(v)).toHaveLength(1);
  });

  it("ignores a contact with no address at all", () => {
    const v = vendor({ contacts: [{ id: "c1", name: "Sales", phone: "+91 98100 12345" }] });
    expect(quoteRecipients(v)).toEqual([]);
    expect(canBeAsked(v)).toBe(false);
  });
});

describe("which suppliers to suggest", () => {
  const ingram = withContact({ id: "v1", name: "Ingram Micro", brands: ["Microsoft", "HP"] });
  const redington = withContact({ id: "v2", name: "Redington", brands: ["HP", "Lenovo"] });
  const niche = withContact({ id: "v3", name: "Alpha Networks", brands: ["Cisco"] });

  it("puts the ones who carry the brand first", () => {
    const got = suggestVendors([niche, redington, ingram], ["Microsoft"]);
    expect(got[0]!.id).toBe("v1");
  });

  it("SUGGESTS, NEVER FILTERS — everybody is still offered", () => {
    /* A buyer who wants to ask somebody unexpected must be able to:
       that is how a new supplier gets its first order. */
    const got = suggestVendors([niche, redington, ingram], ["Microsoft"]);
    expect(got.map((v) => v.id).sort()).toEqual(["v1", "v2", "v3"]);
  });

  it("leaves out a supplier nobody could write to", () => {
    const silent = vendor({ id: "v4", name: "No Contact", brands: ["Microsoft"] });
    expect(suggestVendors([ingram, silent], ["Microsoft"]).map((v) => v.id)).toEqual(["v1"]);
  });

  it("leaves out one that has been retired", () => {
    const gone = withContact({ id: "v5", name: "Closed Down", brands: ["HP"], active: false });
    expect(suggestVendors([redington, gone], ["HP"]).map((v) => v.id)).toEqual(["v2"]);
  });

  it("matches a brand whatever the case and spacing", () => {
    const got = suggestVendors([niche, ingram], ["  microsoft  "]);
    expect(got[0]!.id).toBe("v1");
  });

  it("offers them alphabetically when the requirement names no brand", () => {
    expect(suggestVendors([redington, ingram, niche], []).map((v) => v.name))
      .toEqual(["Alpha Networks", "Ingram Micro", "Redington"]);
  });
});

describe("starting the master from what is already on file", () => {
  it("FOLDS THREE SPELLINGS INTO ONE SUPPLIER", () => {
    /* "Ingram", "ingram" and "INGRAM  MICRO" were three suppliers as far
       as the CRM was concerned, which is why nothing could be compared
       across requirements. */
    const names = vendorNamesFound(
      [{ vendorPrices: [{ vendor: "Ingram" }, { vendor: "ingram" }] }],
      [{ vendorName: "INGRAM" }, { vendorName: "Redington (India) Limited" }],
    );
    expect(names).toEqual(["Ingram", "Redington (India) Limited"]);
  });

  it("keeps the first spelling seen, for somebody to tidy afterwards", () => {
    expect(vendorNamesFound([{ vendorPrices: [{ vendor: "Ingram  Micro" }] }], [])).toEqual(["Ingram Micro"]);
  });

  it("ignores blanks and missing fields rather than inventing a supplier", () => {
    expect(vendorNamesFound(
      [{ vendorPrices: [{ vendor: "  " }, {}] }, {}],
      [{ vendorName: "" }, {}],
    )).toEqual([]);
  });
});

describe("naming a supplier", () => {
  it("never shows an empty heading", () => {
    expect(vendorLabel({ name: "" })).toBe("Unnamed supplier");
    expect(vendorLabel({ name: " Ingram " })).toBe("Ingram");
  });
});
