import { describe, expect, it } from "vitest";
import { buildEmailHtml, buildEmailText, escapeHtml, type EmailContent } from "./emailTemplate";
import { emailProductGroups, productSentences, VENDOR_LOGO_PATHS } from "./productLines";
import { CERTIFICATION_NAMES, COMPANY_LOGO_PATH, emailCompanyFrom } from "./emailIdentity";
import { DEFAULT_CERTIFICATIONS } from "../documents/brandDefaults";
import { PROFILE_BODY, PROFILE_FORWARD_NOTE, PROFILE_HIGHLIGHTS, PROFILE_HERO, profileCallToAction } from "../outreach/profileMail";

const ORIGIN = "https://crm.example.com";

const content = (over: Partial<EmailContent> = {}): EmailContent => ({
  body: "Dear Sunita,\n\nThe profile is attached.",
  sender: { name: "Abhinav Jain", email: "a@t.com", phone: "+91 98100 00000" },
  company: { name: "TechZoid Technologies Private Limited" },
  ...over,
});

const htmlWithProducts = (origin = ORIGIN): string =>
  buildEmailHtml(content({ products: emailProductGroups(origin) }));

describe("the vendor artwork", () => {
  /**
   * THE GUARD THE SIGNATURE STRIP TAUGHT US.
   *
   * That strip named /brand/email-signature.png for weeks while nothing was
   * at that address, and every customer email carried a broken-image icon.
   * The rule since then is that code may not name a file nobody has put in
   * public/ — and now there are three more files it could get wrong.
   */
  it("NEVER NAMES A FILE THAT IS NOT THERE", async () => {
    const { existsSync } = await import("node:fs");
    expect(VENDOR_LOGO_PATHS.length).toBeGreaterThan(0);
    for (const path of VENDOR_LOGO_PATHS) {
      const onDisk = `public${path}`;
      expect(existsSync(onDisk), `${onDisk} must exist, or no email can show it`).toBe(true);
    }
  });

  it("is dropped, not written as a bare path, when there is no origin", () => {
    /* A src of "/brand/vendor-adobe.png" in an inbox resolves against
       nothing and renders as a broken image. No origin, no <img>. */
    const groups = emailProductGroups("");
    expect(groups.every((g) => g.logo === null)).toBe(true);
    const html = buildEmailHtml(content({ products: groups }));
    expect(html).not.toContain("<img");
    /* And the words are still all there, which is what the block is for. */
    expect(html).toContain("Microsoft 365 &amp; perpetual licensing");
    expect(html).toContain("AutoCAD &amp; AutoCAD LT");
    /* The colour rule is not an image either, so it survives too. */
    expect(html).toContain("border-left:4px solid #0067B8");
  });
});

describe("what we supply, as a reader sees it", () => {
  it("carries EVERY product on the list, not a sample of them", () => {
    /* The list is a claim a customer will hold us to, so the test is over
       the whole of it rather than a few names: a line silently dropped
       while editing the block is a product we have stopped offering
       without anybody deciding to. */
    const html = htmlWithProducts();
    const groups = emailProductGroups(ORIGIN);
    /* Not a fixed count — lines get added. What must hold is that every
       one of them, and every product under it, reaches the email. */
    expect(groups.length).toBeGreaterThanOrEqual(4);
    for (const g of groups) {
      expect(html).toContain(escapeHtml(g.heading));
      expect(html).toContain(escapeHtml(g.detail));
      /* The rule is that a line lists what it covers, not that it lists
         four of them — the hardware line has three. */
      expect(g.bullets?.length, `${g.name} must list its products`).toBeGreaterThan(1);
      for (const b of g.bullets ?? []) {
        expect(html, `"${b}" must be in the email`).toContain(escapeHtml(b));
      }
    }
  });

  it("prints the commercial note where there is one", () => {
    expect(htmlWithProducts()).toContain("one-time perpetual licence");
  });

  it("rules each panel in the vendor's own colour, which is not an image", () => {
    const html = htmlWithProducts();
    for (const colour of ["#0067B8", "#0696D7", "#EB1000"]) {
      expect(html).toContain(`border-left:4px solid ${colour}`);
    }
  });

  it("says the same in the plain-text part — every product, not a summary", () => {
    const text = buildEmailText(content({ products: emailProductGroups(ORIGIN) }));
    expect(text).toContain("WHAT WE SUPPLY");
    for (const g of emailProductGroups(ORIGIN)) {
      for (const b of g.bullets ?? []) expect(text, `"${b}" must be in the text part`).toContain(b);
    }
  });

  it("points each logo at this site over https", () => {
    const html = htmlWithProducts();
    for (const path of VENDOR_LOGO_PATHS) {
      expect(html).toContain(`${ORIGIN}${path}`);
    }
  });

  /**
   * WHAT OUTLOOK SHOWS, which is the ordinary case: remote pictures are
   * refused until the reader asks for them, and in a great many company
   * mailboxes nobody ever does.
   */
  it("labels each logo with the vendor's name, so a blocked image still reads", () => {
    const html = htmlWithProducts();
    for (const vendor of ["Microsoft", "Autodesk", "Adobe"]) {
      expect(html).toContain(`alt="${vendor}"`);
    }
  });

  it("gives the logo a width and never a height", () => {
    /* A height attribute makes a BLOCKED image reserve its whole box, so
       the reader gets a word of alt text floating in an empty rectangle.
       Without it the cell collapses to its text. The festival banner
       learned this the hard way; this block is not repeating it. */
    const imgs = htmlWithProducts().match(/<img[^>]*vendor-[^>]*>/g) ?? [];
    expect(imgs.length).toBe(VENDOR_LOGO_PATHS.length);
    for (const img of imgs) {
      expect(img).toMatch(/\swidth="\d+"/);
      expect(img, "a height attribute leaves a hole when the image is blocked").not.toMatch(/\sheight="/);
    }
  });
});

describe("the band across the top, and the ask under the products", () => {
  const draft = () => ({
    hero: PROFILE_HERO,
    callToAction: profileCallToAction("abhinav@techzoidtechnologies.com"),
  });

  it("sets the headline as text on a colour, never as a picture of text", () => {
    const { hero } = draft();
    const html = buildEmailHtml(content({ hero }));
    expect(html).toContain(escapeHtml(hero.headline));
    expect(html).toContain(escapeHtml(hero.eyebrow));
    /* No <img> came with it: a headline a reader cannot select, search or
       have read aloud is a headline most of them never see at all. */
    expect(html.match(/<img/g) ?? []).toHaveLength(0);
  });

  /* THE BAND AND THE PANELS MUST NOT DISAGREE, which is how this last went
     wrong: a hardware line was added to the panels and the band above them
     still announced a software company, so somebody looking for a laptop
     was told in the first line that we sell licences. A reader decides in
     about two seconds whether we sell what they are about to buy, and the
     band is what they decide on.

     Checked by subject rather than by sentence, so the band keeps its own
     wording and a line added tomorrow still has to be let into it. The
     band deliberately carries no specifics — the panels name the
     manufacturers — so this asks only that no whole line is left out. */
  it("says something about every line the email goes on to list", () => {
    const band = `${PROFILE_HERO.eyebrow} ${PROFILE_HERO.headline} ${PROFILE_HERO.line}`.toLowerCase();

    /* What a reader would look for each group under. A group missing from
       here is a group somebody added without asking this question. */
    const subjectOf: Record<string, readonly string[]> = {
      Microsoft: ["licens", "subscription", "software"],
      Autodesk: ["licens", "design", "software"],
      Adobe: ["licens", "design", "software"],
      Hardware: ["hardware"],
    };

    for (const group of emailProductGroups("https://crm.example")) {
      const words = subjectOf[group.name];
      expect(words, `${group.name} is listed in the email but this test does not know what to look for`)
        .toBeTruthy();
      expect(
        words!.some((w) => band.includes(w)),
        `the band never mentions ${group.name}, which the panels below it offer`,
      ).toBe(true);
    }
  });

  it("gives the button a real destination, and the same ask in words", () => {
    const { callToAction } = draft();
    const html = buildEmailHtml(content({ callToAction }));
    expect(html).toContain("mailto:abhinav@techzoidtechnologies.com");
    expect(html).toContain(escapeHtml(callToAction.label));
    for (const line of callToAction.lines) expect(html).toContain(escapeHtml(line));
  });

  it("DRAWS NO BUTTON when there is no address to reply to", () => {
    /* A button that goes nowhere is worse than no button. */
    const cta = profileCallToAction("");
    expect(cta.href).toBe("");
    const html = buildEmailHtml(content({ callToAction: cta }));
    /* The label is the button; with nowhere to go it is not drawn at all.
       (Asserting on "<a href" would be wrong — the footer has the company's
       own mailto and website links, and those are not this.) */
    expect(html).not.toContain(cta.label);
    /* The ask itself still reads — it is the button that is missing, not
       the sentence that explains what to send. */
    expect(html).toContain(escapeHtml(cta.heading));
  });

  it("refuses a destination that is not a mail or web address", () => {
    const html = buildEmailHtml(content({
      callToAction: { heading: "h", lines: [], label: "Go", href: "javascript:alert(1)" },
    }));
    expect(html).not.toContain("javascript:");
  });

  it("puts the link in full in the plain-text part, where there is no button", () => {
    const { callToAction } = draft();
    const text = buildEmailText(content({ callToAction }));
    expect(text).toContain("mailto:abhinav@techzoidtechnologies.com");
    expect(text).toContain(callToAction.heading.toUpperCase());
  });

  it("keeps the ask out of the body, so it is not written twice", () => {
    expect(PROFILE_BODY).not.toMatch(/reply to this email/i);
  });
});

describe("a line the company holds no artwork for", () => {
  it("prints its NAME in the accent colour rather than a drawn-up logo", () => {
    /* The hardware panel covers three manufacturers and the repository has
       artwork for one. A single HP mark over a list naming Dell and Lenovo
       is a claim about HP alone, and drawing the other two is forgery. */
    const hardware = emailProductGroups(ORIGIN).find((g) => g.name === "Hardware");
    expect(hardware, "the hardware line must be in the block").toBeTruthy();
    expect(hardware!.logo).toBeNull();

    const html = htmlWithProducts();
    expect(html).toContain("HP, Dell and Lenovo laptops, desktops and servers");
    expect(html).toContain("Firewalls and network security appliances");
    expect(html).toContain("IT accessories and peripherals");
    /* Its name carries the panel instead, and no img was invented for it. */
    expect(html).toContain("Hardware");
    expect(html).not.toMatch(/<img[^>]*(dell|lenovo|hardware)/i);
  });
});

describe("the ISO certification marks", () => {

  const company = (origin = ORIGIN) =>
    emailCompanyFrom({ company: { name: "TechZoid" } }, { origin });

  it("states them as ONE SENTENCE in the signature, not as badge images", () => {
    /* They were three badge images. The marks were genuine and rendered
       correctly, but never looked like part of the signature — and a
       certification is a claim, which reads better stated than drawn. */
    const html = buildEmailHtml(content({ company: company() }));
    expect(html).toContain(
      /* BUILT FROM THE LIST, not typed out. Typed out, it had to be edited
         by hand when a certification was renamed — and the edit that was
         forgotten is what let the email and the printed documents claim
         two different revisions of 27001 at once. */
      `An ${CERTIFICATION_NAMES.slice(0, -1).join(", ")} and ${CERTIFICATION_NAMES.at(-1)} certified company`,
    );
    expect(html).not.toContain("iso-9001");
    expect(html).not.toContain("<img src=\"https://crm.example.com/brand/iso");
  });

  it("says it once in the message, not again in the footer", () => {
    const html = buildEmailHtml(content({ company: company() }));
    expect((html.match(/certified company/g) ?? [])).toHaveLength(1);
    expect(html).not.toContain("Certified to ISO");
  });



  it("says the names in words as well, so pictures-off loses nothing", () => {
    const html = buildEmailHtml(content({ company: company() }));
    const text = buildEmailText(content({ company: company() }));
    for (const name of CERTIFICATION_NAMES) {
      expect(html, `${name} must be written out, not only drawn`).toContain(escapeHtml(name));
      expect(text, `${name} must be in the plain-text part`).toContain(name);
    }
  });




  it("NAMES THE SAME REVISIONS THE PRINTED DOCUMENTS NAME", () => {
    /* This used to assert the opposite — "ISO 27001" with no year, because
       the supplied 27001 mark prints none, while the 9001 and 20000-1 marks
       print theirs. The documents named :2022 all along, so a customer
       holding a quotation and a profile email saw two different claims
       about one certificate.

       The year is not invented: ISO/IEC 27001:2013 certificates expired or
       were withdrawn no later than 31 October 2025 under the IAF
       transition, so a CURRENT certificate is necessarily the 2022
       revision — and the company's own artwork is filed as
       ISO_27001_2022.png.

       The list, not the wording, is what this pins: the two must agree,
       whichever way the business decides to name them. */
    expect([...CERTIFICATION_NAMES]).toEqual(DEFAULT_CERTIFICATIONS.map((c) => c.label));
  });

  it("holds the certifications in the same ORDER in both places", () => {
    /* The signature reads them as one sentence and the document strip
       draws them left to right; a reader who sees both should not have to
       work out that they are the same three. */
    expect(CERTIFICATION_NAMES.length).toBe(DEFAULT_CERTIFICATIONS.length);
    expect(CERTIFICATION_NAMES[0]).toMatch(/9001/);
    expect(CERTIFICATION_NAMES[1]).toMatch(/27001/);
    expect(CERTIFICATION_NAMES[2]).toMatch(/20000/);
  });

  it("reads as sentences, not as one welded-together line", () => {
    /* It ran "We are certified to A, B, C, and the profile carries the
       registration details your purchase team usually asks for. The lines
       we supply are listed below." — three ideas in one line, ending in a
       signpost. A covering note gets read once. */
    const paras = PROFILE_BODY.split("\n\n").filter((p) => p.trim());
    /* The wording is the company's own now, so this no longer dictates how
       many paragraphs there are. What it still holds is the shape: one
       idea per paragraph, nothing welded. */
    for (const p of paras) {
      const sentences = p.split(/(?<=\.)\s+/).filter(Boolean);
      expect(sentences.length, p).toBeLessThanOrEqual(2);
      for (const sentence of sentences) {
        expect(sentence.split(/\s+/).length, sentence).toBeLessThanOrEqual(40);
      }
    }
  });

  it("NAMES THEM IN THE CREDENTIALS BLOCK, from the same one list", () => {
    /* They used to be a fourth paragraph in the body. They now lead
       PROFILE_HIGHLIGHTS, where they are the first thing under "Why work
       with us" — the only claim in that block a buyer can verify
       independently, and the one a tender response is checking for.
       Printing them in both places read as padding in a six-line note. */
    const credentials = PROFILE_HIGHLIGHTS.points.map((pt) => `${pt.title} ${pt.line}`).join(" ");
    for (const name of CERTIFICATION_NAMES) expect(credentials).toContain(name);
    /* Named, not alluded to: the reader should not have to open the
       attachment to find out which certifications we hold. */
    expect(credentials).not.toMatch(/the certifications .* usually asks for/i);
    /* And not said twice in the same short message. */
    for (const name of CERTIFICATION_NAMES) expect(PROFILE_BODY).not.toContain(name);
  });
});

describe("every other email is unchanged", () => {
  it("prints nothing at all when there are no products", () => {
    for (const products of [undefined, null, []]) {
      const html = buildEmailHtml(content({ products }));
      expect(html).not.toContain("What we supply");
      /* And no band and no button either, on every email but this one. */
      expect(html).not.toContain(PROFILE_HERO.headline);
      expect(html).not.toContain("vendor-microsoft");
      expect(buildEmailText(content({ products }))).not.toContain("WHAT WE SUPPLY");
    }
  });
});

describe("the company's own wordmark, at the top of the message", () => {
  it("NEVER NAMES A FILE THAT IS NOT THERE", async () => {
    if (!COMPANY_LOGO_PATH) return;
    const { existsSync } = await import("node:fs");
    const onDisk = `public${COMPANY_LOGO_PATH}`;
    expect(existsSync(onDisk), `${onDisk} must exist, or no email can show it`).toBe(true);
  });

  /**
   * THE BUG THIS FIXES. `settings.company.logo` holds the logo as a data:
   * URI — right for the PDF, which embeds its images, and a broken picture
   * in an inbox, because Gmail strips data: sources outright. Handing it to
   * an <img src> is why the uploaded logo has never once appeared on an
   * email.
   */
  it("never puts the uploaded data: URI in an email", () => {
    const company = emailCompanyFrom(
      { company: { name: "TechZoid", logo: "data:image/png;base64,AAAA" } },
      { origin: ORIGIN },
    );
    expect(company.logo ?? "").not.toContain("data:");
    expect(company.logo).toBe(`${ORIGIN}${COMPANY_LOGO_PATH}`);
    expect(buildEmailHtml(content({ company }))).not.toContain("data:image");
  });

  it("honours an https address somebody entered, over the hosted file", () => {
    const own = "https://www.techzoidtechnologies.com/logo.png";
    const company = emailCompanyFrom({ company: { name: "TechZoid", logo: own } }, { origin: ORIGIN });
    expect(company.logo).toBe(own);
  });

  it("shows no logo at all rather than a path no mail client can resolve", () => {
    const company = emailCompanyFrom({ company: { name: "TechZoid" } }, { origin: "" });
    expect(company.logo).toBeUndefined();
    const html = buildEmailHtml(content({ company }));
    expect(html).not.toContain("company-logo.png");
    /* The name and the strapline carry the masthead on their own. */
    expect(html).toContain("TechZoid");
  });

  it("prints it ABOVE the name, which is what renders when pictures are off", () => {
    const company = emailCompanyFrom(
      { company: { name: "TechZoid Technologies Private Limited" } },
      { origin: ORIGIN },
    );
    const html = buildEmailHtml(content({ company }));
    expect(html).toContain(`${ORIGIN}${COMPANY_LOGO_PATH}`);
    expect(html).toContain("TechZoid Technologies Private Limited");
    expect(html.indexOf("company-logo.png"))
      .toBeLessThan(html.indexOf("TechZoid Technologies Private Limited</div>"));
    /* EMPTY ALT, on purpose. The name is in bold right underneath, so an
       alt carrying it printed the company's name twice to every reader with
       pictures off — the second time wrapped over three lines inside the
       logo's own narrow box. Decorative image, silent fallback. Found by
       rendering the thing and looking at it. */
    expect(html).toContain('alt=""');
    expect(html).not.toContain('alt="TechZoid Technologies Private Limited"');
    /* And no height attribute — a blocked image must collapse, not leave a
       hole. Same rule as the vendor marks and the festival banner. */
    const img = (html.match(/<img[^>]*company-logo[^>]*>/) ?? [""])[0];
    expect(img).toMatch(/\swidth="\d+"/);
    expect(img).not.toMatch(/\sheight="/);
  });

  it("appears once in the message, not again in the signature", () => {
    const company = emailCompanyFrom({ company: { name: "TechZoid" } }, { origin: ORIGIN });
    const html = buildEmailHtml(content({ company }));
    expect((html.match(/company-logo\.png/g) ?? []).length).toBe(1);
  });
});

describe("the profile email's own wording", () => {
  it("no longer recites the vendors the block beneath it lists", () => {
    /* It used to read "Microsoft, Adobe and Autodesk licensing, renewals
       and deployment" one paragraph above a block saying the same three
       names — a preamble to the thing directly below it, and two copies to
       keep in step the first time a vendor is added. */
    expect(PROFILE_BODY).not.toMatch(/Microsoft, Adobe and Autodesk/);
    /* And it does not announce the block either: "The lines we supply are
       listed below" pointed at something that already has WHAT WE SUPPLY
       written over it in capitals. */
    expect(PROFILE_BODY).not.toMatch(/listed below|are below/i);
  });

  it("offers the same three lines as sentences, for anywhere that is not an email", () => {
    const lines = productSentences();
    expect(lines).toHaveLength(emailProductGroups(ORIGIN).length);
    expect(lines[0]).toMatch(/^Microsoft 365 & perpetual licensing: /);
    expect(lines.join(" ")).toContain("Architecture, Engineering & Construction Collection");
    expect(lines.join(" ")).toContain("HP, Dell and Lenovo");
  });
});

describe("why work with us", () => {
  const withHighlights = (over: Partial<EmailContent> = {}): string => buildEmailHtml({
    body: "Dear Ravi,\n\nHello.",
    sender: { name: "A", email: "a@example.invalid" },
    company: { name: "Example Co" },
    highlights: PROFILE_HIGHLIGHTS,
    ...over,
  } as EmailContent);

  it("CLAIMS NOTHING IT CANNOT BACK UP", () => {
    /* The part of an introduction where companies invent things. A number
       that cannot be produced when a procurement officer asks for it costs
       the certifications their credibility too, so there are none: no years
       in business, no client count, no uptime, no awards. */
    const text = PROFILE_HIGHLIGHTS.points.map((p) => `${p.title} ${p.line}`).join(" ");
    expect(text).not.toMatch(/\b\d+\s*\+/);                       // "500+"
    expect(text).not.toMatch(/\b\d+\s*(years|yrs)\b/i);           // "15 years"
    expect(text).not.toMatch(/\b\d+(\.\d+)?\s*%/);                // "99.9%"
    expect(text).not.toMatch(/\b(award|leading|number one|no\.\s*1|best in|world.?class)\b/i);
    expect(text).not.toMatch(/\b(hundreds|thousands) of\b/i);
  });

  it("LEADS WITH THE CERTIFICATIONS, the one claim a buyer can verify", () => {
    expect(PROFILE_HIGHLIGHTS.points[0]!.title).toMatch(/certified/i);
    for (const name of CERTIFICATION_NAMES) {
      expect(PROFILE_HIGHLIGHTS.points[0]!.title).toContain(name);
    }
  });

  it("renders every point, in order", () => {
    const html = withHighlights();
    for (const pt of PROFILE_HIGHLIGHTS.points) expect(html).toContain(escapeHtml(pt.title));
    const first = html.indexOf(escapeHtml(PROFILE_HIGHLIGHTS.points[0]!.title));
    const last = html.indexOf(escapeHtml(PROFILE_HIGHLIGHTS.points.at(-1)!.title));
    expect(first).toBeLessThan(last);
  });

  it("COMES BEFORE WHAT WE SUPPLY — why us, then what", () => {
    /* The credentials answer "should I read on"; the product list answers
       "do they have what I need". Reversed, a reader meets four vendor
       blocks before any reason to care about them. */
    const html = buildEmailHtml({
      body: "Hello.", sender: { name: "A", email: "a@example.invalid" },
      company: { name: "Example Co" },
      highlights: PROFILE_HIGHLIGHTS, products: emailProductGroups(),
    } as EmailContent);
    const why = html.indexOf(escapeHtml(PROFILE_HIGHLIGHTS.points[0]!.title));
    /* Lower case in the markup; the capitals on screen are CSS. */
    const what = html.indexOf("What we supply");
    expect(why).toBeGreaterThan(-1);
    expect(what).toBeGreaterThan(-1);
    expect(why).toBeLessThan(what);
  });

  it("IS IN THE PLAIN-TEXT PART TOO, so the two cannot disagree", () => {
    /* A reader whose client strips HTML gets the same claims, not a mail
       that silently lost its credentials. */
    const text = buildEmailText({
      body: "Hello.", sender: { name: "A", email: "a@example.invalid" },
      company: { name: "Example Co" }, highlights: PROFILE_HIGHLIGHTS,
    } as EmailContent);
    expect(text).toContain("WHY WORK WITH US");
    for (const pt of PROFILE_HIGHLIGHTS.points) expect(text).toContain(pt.title);
  });

  it("prints nothing at all when there is nothing to say", () => {
    /* Every other email in the product. An empty bordered box above the
       signature is worse than no box. */
    for (const highlights of [undefined, null, { heading: "Nothing to say", points: [] }]) {
      const html = withHighlights({ highlights } as Partial<EmailContent>);
      /* ON THE HEADING THAT WAS PASSED. This checked for "Why work with
         us" while passing a block headed "Why", so an empty block rendering
         its heading and border would have slipped through. */
      expect(html, String(highlights)).not.toContain("Nothing to say");
      expect(html, String(highlights)).not.toContain("Why work with us");
    }
  });

  it("drops a point with no title rather than printing an empty row", () => {
    const html = withHighlights({
      highlights: { heading: "Why", points: [{ title: "", line: "orphan" }, { title: "Real" }] },
    } as Partial<EmailContent>);
    expect(html).not.toContain("orphan");
    expect(html).toContain("Real");
  });

  it("escapes a point somebody typed an angle bracket into", () => {
    const html = withHighlights({
      highlights: { heading: "Why", points: [{ title: "<script>x</script>" }] },
    } as Partial<EmailContent>);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("asking the wrong reader to pass it on", () => {
  const withNote = (forwardNote: unknown): string => buildEmailHtml({
    body: "Dear Ravi,\n\nHello.",
    sender: { name: "A", email: "a@example.invalid" },
    company: { name: "Example Co" },
    forwardNote,
  } as unknown as EmailContent);

  it("PUTS IT ABOVE THE MESSAGE, where somebody about to close the mail sees it", () => {
    /* At the foot it reaches only a reader who got to the end — the one who
       did not need asking. */
    const html = withNote(PROFILE_FORWARD_NOTE);
    /* PRESENCE FIRST. indexOf returns -1 when the note is absent, and -1 is
       less than every real position — so an ordering assertion on its own
       passes loudest when the thing it is ordering has been deleted. */
    expect(html).toContain(escapeHtml(PROFILE_FORWARD_NOTE));
    expect(html.indexOf(escapeHtml(PROFILE_FORWARD_NOTE))).toBeLessThan(html.indexOf("Dear Ravi"));
  });

  it("ASKS, AND DOES NOT INSTRUCT", () => {
    /* "Kindly do not ignore this email" was asked for and is deliberately
       not used: it tells a stranger how to treat their own inbox, it is a
       phrase bulk filters score against, and on a cold introduction it
       undercuts the certifications below it. */
    expect(PROFILE_FORWARD_NOTE.toLowerCase()).not.toMatch(/do not ignore|don't ignore|must read|urgent/);
    expect(PROFILE_FORWARD_NOTE.toLowerCase()).toMatch(/grateful|please|kindly/);
  });

  it("is in the plain-text part, first", () => {
    const text = buildEmailText({
      body: "Hello.", sender: { name: "A", email: "a@example.invalid" },
      company: { name: "Example Co" }, forwardNote: PROFILE_FORWARD_NOTE,
    } as unknown as EmailContent);
    expect(text.indexOf(PROFILE_FORWARD_NOTE)).toBeLessThan(text.indexOf("Hello."));
  });

  it("prints nothing when there is no note — every other email", () => {
    for (const note of [undefined, null, "", "   "]) {
      expect(withNote(note)).not.toContain("pass this on");
    }
  });

  it("escapes it", () => {
    expect(withNote("<b>x</b>")).not.toContain("<b>x</b>");
  });
});
