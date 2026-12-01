import { describe, expect, it } from "vitest";
import { BRAND_ALIASES, brandKeyFor, brandLogoFor, normaliseBrand } from "./brandLogo";
import { BRAND_LOGOS, DOC_IMAGES } from "../../app/demoData";

/**
 * These decide whether another company's trademark goes on a document a
 * customer reads, so the cases that matter most are the ones where NO logo
 * is drawn.
 */

describe("the brands that resolve", () => {
  it("matches the plain name, however it was typed", () => {
    expect(brandKeyFor("HP")).toBe("hp");
    expect(brandKeyFor("hp")).toBe("hp");
    expect(brandKeyFor("  HP  ")).toBe("hp");
    expect(brandKeyFor("Microsoft")).toBe("microsoft");
    expect(brandKeyFor("ADOBE")).toBe("adobe");
    expect(brandKeyFor("Autodesk")).toBe("autodesk");
    expect(brandKeyFor("Acer")).toBe("acer");
    expect(brandKeyFor("Cisco")).toBe("cisco");
  });

  it("MATCHES THE BRAND INSIDE A PRODUCT NAME, which is how people type it", () => {
    /* Nobody fills a brand column with the bare word. They write what they
       are selling, and the old exact-match lookup printed a logo on
       neither of these. */
    expect(brandKeyFor("Microsoft 365 E3")).toBe("microsoft");
    expect(brandKeyFor("Adobe Acrobat Pro DC")).toBe("adobe");
    expect(brandKeyFor("Cisco Catalyst 9200")).toBe("cisco");
    expect(brandKeyFor("HP LaserJet Pro M404dn")).toBe("hp");
  });

  it("reads a hyphen as a space, not as part of the word", () => {
    expect(brandKeyFor("Hewlett-Packard")).toBe("hp");
    expect(brandKeyFor("Hewlett Packard")).toBe("hp");
  });

  it("survives the punctuation people actually type", () => {
    expect(brandKeyFor("Adobe®")).toBe("adobe");
    expect(brandKeyFor("Microsoft (India)")).toBe("microsoft");
    expect(brandKeyFor("HP, Inc.")).toBe("hp");
    expect(brandKeyFor("Cisco Systems")).toBe("cisco");
  });
});

describe("the brands that deliberately do NOT resolve", () => {
  it("DRAWS NOTHING WHEN TWO BRANDS ARE NAMED", () => {
    /* One cell, two trademarks, and no basis for choosing. Printing either
       puts one company's mark on another's product; printing the text is
       what the document did before logos existed. */
    expect(brandKeyFor("Adobe licences for Microsoft 365")).toBe("");
    expect(brandKeyFor("HP and Acer")).toBe("");
  });

  it("DOES NOT TREAT HPE AS HP", () => {
    /* Hewlett Packard Enterprise split from HP Inc in 2015. They are
       separate companies with separate marks, and the shared first word is
       exactly what makes this easy to get wrong. */
    expect(brandKeyFor("HPE")).toBe("");
    expect(brandKeyFor("HPE ProLiant DL380")).toBe("");
  });

  it("NEVER MATCHES A BRAND BURIED INSIDE ANOTHER WORD", () => {
    /* The whole reason for matching words rather than substrings. A
       two-letter brand inside a longer word is a logo on a line that has
       nothing to do with that company. */
    expect(brandKeyFor("Graphpad Prism")).toBe("");
    expect(brandKeyFor("SHP-2000")).toBe("");
    expect(brandKeyFor("Sharp")).toBe("");
    expect(brandKeyFor("Microsoftware Ltd")).toBe("");
  });

  it("draws nothing for a brand nobody supplied artwork for", () => {
    /* Which is the ordinary case, and must stay unremarkable: the line
       prints its text, exactly as it does today. */
    expect(brandKeyFor("Lenovo")).toBe("");
    expect(brandKeyFor("Dell")).toBe("");
    expect(brandKeyFor("Fortinet")).toBe("");
  });

  it("draws nothing for an empty or meaningless cell", () => {
    expect(brandKeyFor("")).toBe("");
    expect(brandKeyFor("   ")).toBe("");
    expect(brandKeyFor("—")).toBe("");
    expect(brandKeyFor("-")).toBe("");
  });
});

describe("normalising a brand cell", () => {
  it("lowercases, strips punctuation and collapses gaps", () => {
    expect(normaliseBrand("  Hewlett-Packard,  Inc. ")).toBe("hewlett packard inc");
    expect(normaliseBrand("Microsoft®")).toBe("microsoft");
  });

  it("is not thrown by rubbish", () => {
    expect(normaliseBrand(undefined as never)).toBe("");
    expect(normaliseBrand("!!!")).toBe("");
  });
});

describe("the alias list and the artwork behind it", () => {
  it("HAS SUPPLIED ARTWORK FOR EVERY BRAND IT CLAIMS, ON SCREEN AND IN THE PDF", () => {
    /* A brand with no artwork resolves to a logo that does not exist: both
       renderers fall through to the cell's text, so the line looks fine
       and this list quietly says something untrue.

       CHECKED AGAINST BOTH MAPS, not against BRAND_ASSETS. The key is a
       BRAND and the asset is ARTWORK, and they are not always named the
       same — `cisco` is drawn with `ciscoPartner`, the Cisco asset the
       company supplied. Asserting against the asset names instead would
       force the brand keys to be named after files, which is backwards.

       Both maps matter because they are separately maintained: the screen
       takes a `src`, the PDF takes pixel dimensions too, and a brand added
       to one and not the other prints a logo in the preview and plain text
       on the document the customer actually receives. */
    for (const key of Object.keys(BRAND_ALIASES)) {
      expect(BRAND_LOGOS[key], `${key} resolves but has no logo on screen`).toBeTruthy();
      expect(DOC_IMAGES.brands?.[key], `${key} resolves but has no logo in the PDF`).toBeTruthy();
    }
  });

  it("names no brand the renderers do not know about", () => {
    /* The other direction: artwork wired up that nothing can ever resolve
       to is dead weight carried in the bundle, and reads as a brand the
       CRM supports when it does not. */
    const named = new Set(Object.keys(BRAND_ALIASES));
    expect(Object.keys(BRAND_LOGOS).filter((k) => !named.has(k))).toEqual([]);
    expect(Object.keys(DOC_IMAGES.brands ?? {}).filter((k) => !named.has(k))).toEqual([]);
  });

  it("gives each spelling exactly one brand", () => {
    /* Two brands claiming the same alias makes which logo prints depend on
       object key order, which nobody intends and nobody would notice. */
    const seen = new Map<string, string>();
    for (const [key, aliases] of Object.entries(BRAND_ALIASES)) {
      for (const alias of aliases) {
        const norm = normaliseBrand(alias);
        expect(seen.has(norm), `"${alias}" is claimed by both ${seen.get(norm)} and ${key}`).toBe(false);
        seen.set(norm, key);
      }
    }
  });

  it("is the list that was reviewed, named exactly", () => {
    /* Each line puts another company's trademark on a customer-facing
       document. Growing this list is a decision, so it shows up here. */
    expect(Object.keys(BRAND_ALIASES).sort()).toEqual([
      "acer", "adobe", "autodesk", "cisco", "hp", "microsoft",
    ]);
  });
});

describe("handing back the caller's own artwork", () => {
  it("looks the logo up by key, so screen and PDF agree", () => {
    const logos = { microsoft: { src: "ms.png" }, hp: { src: "hp.png" } };
    expect(brandLogoFor("Microsoft 365 E3", logos)).toEqual({ src: "ms.png" });
    expect(brandLogoFor("HP LaserJet", logos)).toEqual({ src: "hp.png" });
  });

  it("hands back nothing for a brand the caller holds no artwork for", () => {
    /* The alias list and the artwork map are separate: a caller may hold
       fewer logos than the list knows about — the demo workspace does. */
    expect(brandLogoFor("Adobe Acrobat", { hp: { src: "hp.png" } })).toBeUndefined();
    expect(brandLogoFor("Lenovo", { hp: { src: "hp.png" } })).toBeUndefined();
  });
});
