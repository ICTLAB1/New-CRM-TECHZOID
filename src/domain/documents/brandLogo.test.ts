import { describe, expect, it } from "vitest";
import { BRAND_ALIASES, UPLOAD_ONLY_ALIASES, brandKeyFor, brandLogoFor, normaliseBrand, uploadedBrandLogos } from "./brandLogo";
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

  it("gives each spelling exactly one brand, ACROSS BOTH TABLES", () => {
    /* Two brands claiming the same alias makes which logo prints depend on
       object key order, which nobody intends and nobody would notice.

       BOTH TABLES, because they are merged into one matcher. A spelling
       claimed in each would be a collision the single-table version of
       this test could never see — and the merge resolves it silently, by
       whichever table spreads last. */
    const seen = new Map<string, string>();
    for (const [key, aliases] of [
      ...Object.entries(BRAND_ALIASES),
      ...Object.entries(UPLOAD_ONLY_ALIASES),
    ]) {
      for (const alias of aliases) {
        const norm = normaliseBrand(alias);
        expect(seen.has(norm), `"${alias}" is claimed by both ${seen.get(norm)} and ${key}`).toBe(false);
        seen.set(norm, key);
      }
    }
  });

  it("KEEPS THE TWO TABLES DISJOINT", () => {
    /* A key in both is not a merge conflict anybody would notice: the
       spread in ALL_ALIASES just drops one silently, and the brand quietly
       stops matching half its spellings. */
    const shipped = new Set(Object.keys(BRAND_ALIASES));
    expect(Object.keys(UPLOAD_ONLY_ALIASES).filter((k) => shipped.has(k))).toEqual([]);
  });

  it("SHIPS NO ARTWORK FOR AN UPLOAD-ONLY BRAND, which would mean it is in the wrong table", () => {
    /* The inverse of the guard above, and the reason this table is allowed
       to skip it. A brand whose artwork IS in the repo belongs in
       BRAND_ALIASES, where the test insists the screen and the PDF both
       have it. Sitting here instead, it would be exempt from that check
       for no reason anybody could reconstruct later. */
    for (const key of Object.keys(UPLOAD_ONLY_ALIASES)) {
      expect(BRAND_LOGOS[key], `${key} has shipped artwork and belongs in BRAND_ALIASES`).toBeFalsy();
      expect(DOC_IMAGES.brands?.[key], `${key} has shipped PDF artwork and belongs in BRAND_ALIASES`).toBeFalsy();
    }
  });

  it("is the list that was reviewed, named exactly", () => {
    /* Each line puts another company's trademark on a customer-facing
       document. Growing this list is a decision, so it shows up here. */
    expect(Object.keys(BRAND_ALIASES).sort()).toEqual([
      /* google: the Google Workspace lockup, supplied 29 Dec 2026. Added
         because the BRAND cell on a Workspace renewal printed the word
         "Google" as text beside rows whose Microsoft and Adobe
         neighbours showed their makers' marks. */
      "acer", "adobe", "autodesk", "cisco", "google", "hp", "microsoft",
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

/**
 * BRANDS AN ADMIN ADDS, with no code change.
 *
 * This is the answer to "add Lenovo, Dell and Seagate": the artwork is a
 * trademark and has to come from the vendor, but once somebody uploads it
 * in Settings → Document the line should draw it. Nobody should need a
 * developer and a deploy to sell a new brand.
 */
describe("brands uploaded in Settings", () => {
  const uploaded = (label: string, over: Record<string, unknown> = {}) =>
    uploadedBrandLogos([{ label, data: "data:image/png;base64,AAAA", w: 200, h: 80, ...over }]);

  it("PUTS AN UPLOADED COREL LOGO ON THE CORELDRAW LINES, which is why the alias list exists", () => {
    /* The reason this was added. "CorelDRAW" is one word, so whole-word
       matching does not see "corel" inside it — and CorelDRAW is the name
       on the box, so a Corel logo uploaded without these aliases would
       miss most of the lines it was uploaded for. */
    const logos = uploaded("Corel");
    for (const cell of [
      "CorelDRAW",
      "CorelDRAW Graphics Suite",
      "CorelDRAW Graphics Suite 2024",
      "CorelDRAW Technical Suite",
      "CorelCAD 2024",
      /* These matched before and must keep matching: the plain alias is
         still in the list, and a two-word "Corel DRAW" is two words. */
      "Corel",
      "Corel DRAW",
      "Corel Painter 2023",
      "Corel Corporation",
    ]) {
      expect(brandLogoFor(cell, logos), `${cell} drew no logo`).toBeTruthy();
    }
  });

  it("TAKES THE LOGO WHETHER THE UPLOAD IS LABELLED Corel OR CorelDRAW", () => {
    /* Both are spellings of the one brand, so either label has to land on
       the same key. Otherwise an admin who types the product name gets a
       second entry that covers fewer lines than the one they meant, and
       nothing on screen says why. */
    expect(Object.keys(uploaded("Corel"))).toEqual(["corel"]);
    expect(Object.keys(uploaded("CorelDRAW"))).toEqual(["corel"]);
    expect(brandLogoFor("CorelDRAW Graphics Suite", uploaded("CorelDRAW"))).toBeTruthy();
    expect(brandLogoFor("Corel Painter", uploaded("CorelDRAW"))).toBeTruthy();
  });

  it("DRAWS NO COREL LOGO UNTIL ONE IS UPLOADED", () => {
    /* The whole justification for the second table. Spellings that resolve
       are not a claim to artwork: on a company that has uploaded none, a
       CorelDRAW line prints its text exactly as it did before. */
    expect(brandLogoFor("CorelDRAW Graphics Suite", {})).toBeUndefined();
    expect(brandLogoFor("CorelDRAW Graphics Suite", BRAND_LOGOS)).toBeUndefined();
  });

  it("NEVER PUTS COREL'S MARK ON A BRAND COREL MERELY OWNS", () => {
    /* WinZip and WordPerfect are Corel's to sell and carry their own
       marks. Rule 4: owned by is not branded as. */
    const logos = uploaded("Corel");
    for (const cell of ["WinZip 28 Pro", "WordPerfect Office", "PaintShop Pro 2023"]) {
      expect(brandLogoFor(cell, logos), `${cell} drew Corel's logo`).toBeUndefined();
    }
  });

  it("STILL REFUSES COREL BURIED IN ANOTHER COMPANY'S NAME", () => {
    /* CoreLogic is a real company and not Corel. The alias list adds
       spellings; it does not relax rule 1. */
    const logos = uploaded("Corel");
    expect(brandLogoFor("CoreLogic Matrix", logos)).toBeUndefined();
    expect(brandLogoFor("Corelation Keystone", logos)).toBeUndefined();
  });

  it("RESOLVES A BRAND THAT IS NOT IN THE BUILT-IN LIST", () => {
    const logos = uploaded("Dell");
    expect(brandLogoFor("Dell PowerEdge R760", logos)).toBeTruthy();
    expect(brandLogoFor("Seagate IronWolf 8TB", uploaded("Seagate"))).toBeTruthy();
    expect(brandLogoFor("Lenovo ThinkPad X1", uploaded("Lenovo"))).toBeTruthy();
  });

  it("matches a two-word brand as two words", () => {
    const logos = uploaded("Quick Heal");
    expect(brandLogoFor("Quick Heal Total Security", logos)).toBeTruthy();
    expect(brandLogoFor("Quick fix", logos)).toBeUndefined();
  });

  it("STILL REFUSES A BRAND NAME BURIED IN ANOTHER WORD", () => {
    /* The upload path must not be a way round the rule that keeps a logo
       off a line that has nothing to do with that company. */
    expect(brandLogoFor("Adelle Sans licence", uploaded("Dell"))).toBeUndefined();
    expect(brandLogoFor("Seagateway", uploaded("Seagate"))).toBeUndefined();
  });

  it("SKIPS AN ENTRY WITH A NAME BUT NO ARTWORK", () => {
    /* Most of the strip is names only, because a logo is a trademark and
       goes in when the vendor supplies the file. Those lines print their
       text, exactly as any unknown brand does. */
    expect(uploadedBrandLogos([{ label: "Dell" }])).toEqual({});
    expect(uploadedBrandLogos([{ label: "", data: "data:image/png;base64,AAAA" }])).toEqual({});
  });

  it("is not thrown by a settings value that is not a list", () => {
    expect(uploadedBrandLogos(undefined)).toEqual({});
    expect(uploadedBrandLogos("nonsense")).toEqual({});
    expect(uploadedBrandLogos([null, 7, "x"])).toEqual({});
  });

  it("REPLACES A KNOWN BRAND'S ARTWORK when the label IS that brand", () => {
    /* How an admin puts a newer HP logo on their documents: upload it
       under any spelling the CRM already knows. */
    expect(Object.keys(uploaded("Hewlett-Packard"))).toEqual(["hp"]);
    expect(Object.keys(uploaded("HP"))).toEqual(["hp"]);
  });

  it("DOES NOT COLLAPSE A SUB-BRAND INTO THE BRAND IT NAMES", () => {
    /* "Microsoft Surface" contains Microsoft but is not Microsoft.
       Collapsing it would put the Surface logo on every Microsoft 365
       line — a helpful upload breaking lines it was never about. Same for
       "Cisco Partner", which is a badge, not the Cisco brand. */
    expect(Object.keys(uploaded("Microsoft Surface"))).toEqual(["microsoft surface"]);
    expect(Object.keys(uploaded("Cisco Partner"))).toEqual(["cisco partner"]);
  });

  it("LETS A MORE EXACT UPLOAD BEAT THE BUILT-IN BRAND", () => {
    /* Uploading a Microsoft Surface logo must not make every Surface line
       ambiguous and logo-less. The longer name accounts for more of the
       cell, so it wins outright. */
    const logos = { ...BRAND_LOGOS, ...uploaded("Microsoft Surface") };
    expect(brandLogoFor("Microsoft Surface Pro 10", logos)).toEqual(
      expect.objectContaining({ src: "data:image/png;base64,AAAA" }),
    );
    /* And a plain Microsoft line still gets Microsoft. */
    expect(brandLogoFor("Microsoft 365 E3", logos)).toEqual(BRAND_LOGOS["microsoft"]);
  });

  it("still draws nothing when two brands tie", () => {
    const logos = { ...BRAND_LOGOS, ...uploaded("Dell") };
    expect(brandLogoFor("Dell and Acer bundle", logos)).toBeUndefined();
  });

  it("carries dimensions through for the PDF, and falls back rather than vanishing", () => {
    /* jsPDF given a zero dimension draws nothing at all. */
    expect(uploaded("Dell")["dell"]).toEqual({ src: "data:image/png;base64,AAAA", w: 200, h: 80 });
    expect(uploaded("Dell", { w: 0, h: 0 })["dell"]).toMatchObject({ w: 100, h: 100 });
  });
});

/* ── GOOGLE WORKSPACE ───────────────────────────────────────────────
   The BRAND cell on a Workspace renewal printed the word "Google" as
   plain text, in a column where its Microsoft and Adobe neighbours
   showed their makers' marks — the one brand on the row that looked
   like a typing mistake rather than a product.

   The spellings matter more here than for the other brands, because the
   cell people actually type is the bare word "Google" while the product
   is Workspace, and because the product has had three names. */
describe("the Google Workspace lockup", () => {
  it("resolves the bare word the brand cell actually contains", () => {
    expect(brandKeyFor("Google")).toBe("google");
    expect(brandKeyFor("Google Workspace Business Starter")).toBe("google");
  });

  it("resolves the product's two former names, still in older rows", () => {
    expect(brandKeyFor("G Suite Basic")).toBe("google");
    expect(brandKeyFor("GSuite")).toBe("google");
    expect(brandKeyFor("Google Apps for Work")).toBe("google");
  });

  it("draws the same artwork on screen and in the PDF", () => {
    expect(BRAND_LOGOS["google"]).toBeTruthy();
    expect(DOC_IMAGES.brands?.["google"]).toBeTruthy();
    expect(BRAND_LOGOS["google"]!.src).toBe(DOC_IMAGES.brands!["google"]!.src);
  });

  /* Flattened onto white like the others: a transparent logo looks right
     in a white email and disappears in a dark-mode client. */
  it("is a real raster, not a stub or a missing file", () => {
    const art = DOC_IMAGES.brands!["google"]!;
    expect(art.src.startsWith("data:image/png;base64,")).toBe(true);
    expect(art.src.length).toBeGreaterThan(2000);
    expect(art.w).toBeGreaterThan(0);
    expect(art.h).toBeGreaterThan(0);
  });

  /* Not a word that merely CONTAINS it. Matching is whole words, and the
     column is free text somebody types. */
  it("does not fire on an unrelated cell", () => {
    expect(brandKeyFor("Googol Analytics Ltd")).not.toBe("google");
  });
});
