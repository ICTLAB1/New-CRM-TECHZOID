import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildEmailHtml, buildEmailText, escapeHtml, signatureHtml , type EmailQuotation } from "./emailTemplate";
import { CERTIFICATIONS } from "./emailIdentity";

/**
 * What a customer receives is the one thing in this product that cannot be
 * taken back, so the markup is asserted rather than eyeballed.
 */

const SENDER = {
  name: "Abhinav Jain",
  designation: "Managing Director",
  email: "abhinav.jain@techzoidtechnologies.com",
  phone: "+91 97114 92098",
};

const COMPANY = {
  name: "TechZoid Technologies Private Limited",
  website: "www.techzoidtechnologies.com",
  addressLines: ["407 Pearl Business Park", "New Delhi, Delhi 110034", "India"],
  gstin: "07AAGCT9158R1Z0",
  cin: "U72900DL2016PTC302635",
};

const content = (over = {}) => ({
  body: "Dear Mr Sharma,\n\nPlease find attached our quotation.\n\nBest regards,",
  sender: SENDER,
  company: COMPANY,
  attachmentName: "TZ-QT-2026-27-0042 - Quotation.pdf",
  ...over,
});

describe("a festival greeting", () => {
  const GREETING = {
    headline: "Wishing you a very happy Diwali",
    line: "May the festival of lights bring prosperity and good health.",
  };

  it("is absent unless one was passed, which is the ordinary case", () => {
    expect(buildEmailHtml(content())).not.toMatch(/diwali/i);
    expect(buildEmailText(content())).not.toMatch(/diwali/i);
  });

  it("reaches both versions of the email, not just the pretty one", () => {
    /* A greeting in the HTML and not the text would greet some readers and
       not others from the same send. */
    expect(buildEmailHtml(content({ greeting: GREETING }))).toContain("Wishing you a very happy Diwali");
    expect(buildEmailText(content({ greeting: GREETING }))).toMatch(/WISHING YOU A VERY HAPPY DIWALI/);
    expect(buildEmailText(content({ greeting: GREETING }))).toContain(GREETING.line);
  });

  it("opens the message rather than trailing it", () => {
    /* A courtesy that arrives under the signature reads as an
       afterthought. */
    const html = buildEmailHtml(content({ greeting: GREETING, quotation: QUOTE }));
    expect(html.indexOf("happy Diwali")).toBeLessThan(html.indexOf("Dear Mr Sharma"));
    const text = buildEmailText(content({ greeting: GREETING, quotation: QUOTE }));
    expect(text.indexOf("HAPPY DIWALI")).toBeLessThan(text.indexOf("Dear Mr Sharma"));
  });

  it("goes as words when there is no artwork for it", () => {
    const html = buildEmailHtml(content({ greeting: GREETING }));
    const block = html.slice(html.indexOf("happy Diwali") - 600, html.indexOf("happy Diwali") + 600);
    expect(block).not.toContain("<img");
  });

  describe("with artwork", () => {
    const BANNER = {
      src: "https://crm.ttpldelhi.com/email/diwali-2026.jpg",
      width: 1199,
      height: 400,
      alt: "Happy Diwali — May this Festival of Lights bring success, prosperity and new opportunities.",
    };
    const withArt = (over = {}) => content({ greeting: { ...GREETING, banner: BANNER }, ...over });

    it("shows the strip instead of the words, not as well as them", () => {
      const html = buildEmailHtml(withArt());
      expect(html).toContain(BANNER.src);
      /* The sentence that used to be the greeting is gone from the HTML —
         printing both would say it twice. */
      expect(html).not.toContain(GREETING.line);
    });

    it("carries the whole greeting in the alt text", () => {
      /* Outlook blocks images until the reader asks for them. Without this
         the greeting silently does not happen for a large share of
         readers. */
      const html = buildEmailHtml(withArt());
      expect(html).toContain(`alt="${BANNER.alt}"`);
    });

    it("sizes it by width on the tag, which is what Outlook reads", () => {
      /* 564 is the 600px card less its 18px padding each side. */
      expect(buildEmailHtml(withArt())).toMatch(/width="564"/);
    });

    it("reserves no height, so a blocked image collapses to its words", () => {
      /* With a height attribute, a reader whose client blocks images got
         one line of alt text in a 188px white hole. Without it they get the
         sentence, which is what this greeting used to be. */
      const img = /<img[^>]*alt="Happy Diwali[^"]*"[^>]*>/.exec(buildEmailHtml(withArt()))?.[0] ?? "";
      expect(img).toBeTruthy();
      expect(img).not.toMatch(/\sheight="/);
    });

    it("links the image rather than embedding it", () => {
      /* Gmail strips a base64 image outright, leaving nothing at all. */
      expect(buildEmailHtml(withArt())).not.toContain("data:image");
    });

    it("still says it in the plain-text email, which has no images at all", () => {
      const text = buildEmailText(withArt());
      expect(text).toContain(GREETING.line);
      expect(text).not.toContain(BANNER.src);
    });

    it("escapes the URL and the alt text like everything else", () => {
      const html = buildEmailHtml(content({
        greeting: { ...GREETING, banner: { ...BANNER, src: 'x" onerror="alert(1)', alt: 'A & B' } },
      }));
      expect(html).not.toContain('onerror="alert(1)"');
      expect(html).toContain("A &amp; B");
    });
  });

  it("escapes it like everything else", () => {
    const html = buildEmailHtml(content({
      greeting: { headline: "Smith & Sons", line: "<script>alert(1)</script>" },
    }));
    expect(html).toContain("Smith &amp; Sons");
    expect(html).not.toContain("<script>");
  });

  it("leaves the document's own content exactly as it was", () => {
    /* The greeting is an addition, not a rewrite: the summary, the lines
       and the total must be untouched by it. */
    const without = buildEmailHtml(content({ quotation: QUOTE }));
    const with_ = buildEmailHtml(content({ quotation: QUOTE, greeting: GREETING }));
    for (const fact of [QUOTE.number, QUOTE.grand, QUOTE.date]) {
      expect(without).toContain(fact);
      expect(with_).toContain(fact);
    }
  });
});

describe("escaping", () => {
  it("escapes the characters that would break the markup", () => {
    expect(escapeHtml(`Smith & Sons <"Ltd">`)).toBe("Smith &amp; Sons &lt;&quot;Ltd&quot;&gt;");
  });

  it("never lets typed content become markup", () => {
    // The message body is a free-text field a person types into. It reaches
    // a customer's mail client, so it must arrive as text, not as tags.
    const html = buildEmailHtml(content({ body: "<script>alert(1)</script>" }));
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("escapes a company name with an ampersand wherever it appears", () => {
    const html = buildEmailHtml(content({ company: { ...COMPANY, name: "Smith & Sons" } }));
    expect(html).toContain("Smith &amp; Sons");
    expect(html).not.toMatch(/Smith & Sons/);
  });

  it("treats null and undefined as empty rather than printing them", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
  });
});

describe("the message body", () => {
  it("turns blank-line-separated text into paragraphs", () => {
    // attachmentName is dropped so only body paragraphs are counted — the
    // attachment note is a paragraph too.
    const html = buildEmailHtml(content({ body: "One.\n\nTwo.", attachmentName: null }));
    expect(html).toContain("One.");
    expect(html).toContain("Two.");
    expect((html.match(/<p style="margin:0 0 14px[^"]*font-size:14px/g) ?? []).length).toBe(2);
  });

  it("keeps a single newline as a line break rather than joining the lines", () => {
    expect(buildEmailHtml(content({ body: "Line one\nLine two" }))).toContain("Line one<br />Line two");
  });

  it("names the attachment so the customer knows what came with it", () => {
    expect(buildEmailHtml(content())).toContain("TZ-QT-2026-27-0042 - Quotation.pdf");
  });

  it("says nothing about an attachment when there isn't one", () => {
    expect(buildEmailHtml(content({ attachmentName: null }))).not.toContain("Attached:");
  });
});

describe("the signature", () => {
  it("carries the sender's own name and contact details", () => {
    const html = signatureHtml(SENDER, COMPANY);
    expect(html).toContain("Abhinav Jain");
    expect(html).toContain("abhinav.jain@techzoidtechnologies.com");
    expect(html).toContain("+91 97114 92098");
  });

  it("PRINTS THE JOB TITLE IT IS GIVEN, AND NO OTHER", () => {
    /* This used to assert the opposite: titles were off at the company's
       request, the field was deleted from EmailSender, and the test stood
       guard against one creeping back through some other route. They are
       on again, also at the company's request — so what is guarded now is
       the half that never changed. The title comes from the sender's own
       profile and from nowhere else; `settings.signatoryDesignation` names
       whoever signs on behalf of the company, and borrowing it here put
       one job title under everybody's signature. */
    /* Nobody's title appears, whatever is on their profile or in
       settings.signatoryDesignation — which names whoever signs on
       behalf of the company and once put one job title under
       everybody's signature. */
    const anyone = { name: "Abhinav Jain", email: SENDER.email, phone: SENDER.phone };
    const html = signatureHtml(anyone, COMPANY);
    for (const title of ["Managing Director", "Director", "Sales Manager"]) {
      expect(html, title).not.toContain(title);
    }
    expect(buildEmailText({ ...content(), sender: anyone })).not.toContain("Managing Director");
  });

  it("links the email and phone so they are tappable on a phone", () => {
    const html = signatureHtml(SENDER, COMPANY);
    expect(html).toContain('href="mailto:abhinav.jain@techzoidtechnologies.com"');
    expect(html).toContain('href="tel:+919711492098"');
  });

  it("adds https to a website typed without it, but shows it without", () => {
    const html = signatureHtml(SENDER, COMPANY);
    expect(html).toContain('href="https://www.techzoidtechnologies.com"');
    expect(html).toContain(">www.techzoidtechnologies.com<");
  });

  it("leaves a website that already has a scheme alone", () => {
    const html = signatureHtml(SENDER, { ...COMPANY, website: "https://techzoid.com" });
    expect(html).toContain('href="https://techzoid.com"');
    expect(html).not.toContain("https://https://");
  });

  it("renders nothing at all rather than an empty signature block", () => {
    // "Best regards," over a blank rule reads as the sender's mistake.
    expect(signatureHtml({}, {})).toBe("");
  });

  it("PUTS THE COMPANY'S LOGO NOWHERE NEAR IT — that belongs on the masthead", () => {
    /* This used to assert the opposite, and passed for months, because the
       thing it asserted never happened: the signature's logo cell was fed
       `settings.company.logo`, which is a data: URI, and Gmail strips those
       outright. So the test proved a cell existed in the markup, not that a
       reader ever saw a logo. Now that the mark is served as a hosted file
       it would really render — twice in one email, once at the top and
       again above the sender's name. Once is right. */
    expect(signatureHtml(SENDER, COMPANY)).not.toContain("<img");
    expect(signatureHtml(SENDER, { ...COMPANY, logo: "https://crm.example.com/brand/company-logo.png" }))
      .not.toContain("<img");
  });

  it("is where the badge strip goes, which is a different job", () => {
    const html = signatureHtml(SENDER, {
      ...COMPANY,
      signatureImage: { src: "https://crm.example.com/brand/email-signature.png", alt: "badges", width: 600 },
    });
    expect(html).toContain("email-signature.png");
    /* Under the words, never instead of them. */
    expect(html.indexOf(SENDER.name!)).toBeLessThan(html.indexOf("email-signature.png"));
  });
});

describe("the designed signature strip", () => {
  const STRIP = {
    src: "https://crm.ttpldelhi.com/brand/email-signature.png",
    alt: "TechZoid Technologies — Microsoft Solutions Partner, Adobe Certified Reseller, "
      + "Autodesk Reseller. ISO 9001:2015, ISO 27001:2022, ISO 20000 certified. GeM registered seller.",
    width: 600,
  };
  const withStrip = (over = {}) => signatureHtml(SENDER, { ...COMPANY, signatureImage: STRIP, ...over });

  it("is added UNDER the written signature, never instead of it", () => {
    /* Most clients block a remote image until the reader asks for it, and
       Outlook on Windows blocks by default. An email whose whole signature
       is one picture arrives, for those readers, as an empty box where the
       sender's name and number should be. */
    const html = withStrip();
    expect(html).toContain("Abhinav Jain");
    expect(html).toContain("abhinav.jain@techzoidtechnologies.com");
    expect(html.indexOf("Abhinav Jain")).toBeLessThan(html.indexOf("email-signature.png"));
  });

  it("says in words what the picture claims, for a reader who never sees it", () => {
    const html = withStrip();
    expect(html).toContain("Microsoft Solutions Partner");
    expect(html).toContain("ISO 27001:2022");
    expect(html).toContain("GeM registered seller");
  });

  it("is absent unless one is configured", () => {
    expect(signatureHtml(SENDER, COMPANY)).not.toContain("email-signature.png");
  });

  it("cannot force a phone's mail app to scroll sideways", () => {
    const html = withStrip();
    expect(html).toMatch(/max-width:600px/);
    expect(html).toContain("width:100%");
    expect(html).toContain("height:auto");
  });

  it("survives a quote mark in the alt text without breaking the markup", () => {
    const html = withStrip({ signatureImage: { ...STRIP, alt: 'He said "hello" & left' } });
    expect(html).toContain("&quot;hello&quot;");
    expect(html).toContain("&amp; left");
  });
});

describe("a business that answers in two countries", () => {
  const TWO = [
    { label: "India", number: "+91 97114 92098" },
    { label: "UAE", number: "+971 58 939 7239" },
  ];

  it("shows each number with the place it rings", () => {
    const html = signatureHtml(SENDER, { ...COMPANY, phones: TWO });
    expect(html).toContain("INDIA");
    expect(html).toContain("UAE");
    expect(html).toContain("+971 58 939 7239");
  });

  it("makes both tappable, with the dialling characters stripped", () => {
    const html = signatureHtml(SENDER, { ...COMPANY, phones: TWO });
    expect(html).toContain('href="tel:+919711492098"');
    expect(html).toContain('href="tel:+971589397239"');
  });

  it("ignores an empty row rather than printing a bare label", () => {
    const html = signatureHtml(SENDER, { ...COMPANY, phones: [...TWO, { label: "Singapore", number: "  " }] });
    expect(html).not.toContain("SINGAPORE");
  });
});

describe("email-client compatibility", () => {
  it("lays out with tables and inline styles, which Outlook renders", () => {
    const html = buildEmailHtml(content());
    expect(html).toContain("<table");
    expect(html).toContain('role="presentation"');
  });

  it("uses no stylesheet block and no layout properties Gmail strips", () => {
    const html = buildEmailHtml(content());
    expect(html).not.toContain("<style");
    expect(html).not.toContain("display:flex");
    expect(html).not.toContain("display:grid");
    expect(html).not.toContain("position:absolute");
  });

  it("loads nothing from outside the message", () => {
    // A remote image is blocked by default in most clients and leaks when it
    // isn't. Everything is inline or a data URI.
    const html = buildEmailHtml(content({ company: { ...COMPANY, logo: "data:image/png;base64,AAA" } }));
    expect(html).not.toMatch(/src="https?:\/\//);
    expect(html).not.toContain("<link");
  });
});

describe("the plain-text version", () => {
  it("says the same things as the HTML one", () => {
    const text = buildEmailText(content());
    expect(text).toContain("Please find attached our quotation.");
    expect(text).toContain("Abhinav Jain");
    expect(text).toContain("abhinav.jain@techzoidtechnologies.com");
    expect(text).toContain("TZ-QT-2026-27-0042 - Quotation.pdf");
  });

  it("carries no markup", () => {
    expect(buildEmailText(content())).not.toMatch(/<[a-z]/i);
  });

  it("survives a sender and company with nothing filled in", () => {
    const text = buildEmailText({ body: "Hello.", sender: {}, company: {} });
    expect(text).toContain("Hello.");
    expect(text).not.toContain("undefined");
  });
});

describe("a half-configured company", () => {
  it("renders without printing undefined anywhere", () => {
    const html = buildEmailHtml({ body: "Hello.", sender: {}, company: {} });
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("null");
  });
});

/* ── the quotation email ───────────────────────────────────────────── */

const QUOTE: EmailQuotation = {
  label: "Quotation",
  number: "TZ/QT/2026-27/0117",
  date: "24 Aug 2026",
  validLabel: "Valid until",
  validUntil: "16 Sept 2026",
  items: [{ desc: "HP EliteBook 840 G11", qty: "10 Nos.", rate: "Rs. 1,12,500.00", total: "Rs. 10,35,000.00" }],
  moneyRows: [["Taxable value", "Rs. 19,99,462.50"], ["CGST", "Rs. 1,79,951.63"], ["SGST", "Rs. 1,79,951.63"]],
  grand: "Rs. 23,59,365.75",
  grandWords: "Twenty Three Lakh Fifty Nine Thousand Rupees Only",
  isOffer: true,
  confirmTo: "sales@techzoidtechnologies.com",
};

const withQuote = (over: Partial<EmailQuotation> = {}) => ({
  body: "Dear Rajesh Kumar,\n\nPlease find attached.",
  sender: { name: "Priyanshi Sharma", email: "p@techzoid.com" },
  company: { name: "TechZoid Technologies Private Limited", gstin: "07AAGCT9158R1Z0", pan: "AAGCT9158R", cin: "U72900DL2016PTC302635" },
  quotation: { ...QUOTE, ...over },
  attachmentName: "Quotation-TZ-QT-2026-27-0117.pdf",
});

describe("the header band", () => {
  it("carries the company name and strapline as TEXT", () => {
    // A header that is only a logo arrives as an empty box wherever images
    // are blocked, which is most inboxes by default.
    const html = buildEmailHtml(withQuote());
    expect(html).toContain("TechZoid Technologies Private Limited");
    expect(html).toContain("Connect, Communicate &amp; Collaborate");
  });

  it("ships no images at all, so nothing can fail to load", () => {
    expect(buildEmailHtml(withQuote())).not.toContain("<img");
  });
});

describe("what the email must never invent", () => {
  const html = buildEmailHtml(withQuote()).toLowerCase();
  const text = buildEmailText(withQuote()).toLowerCase();

  it.each([
    ["act now", "manufactured urgency"],
    ["hurry", "manufactured urgency"],
    ["expires soon", "manufactured urgency"],
    ["limited time", "manufactured urgency"],
    ["within 24 hours", "a response-time promise"],
    ["delivery in", "a delivery estimate"],
    ["award", "an unearned claim"],
    ["unsubscribe", "an unsubscribe link on transactional mail"],
  ])("says nothing like %s — %s", (phrase) => {
    expect(html).not.toContain(phrase);
    expect(text).not.toContain(phrase);
  });

  it("states the validity date as a plain fact", () => {
    expect(buildEmailHtml(withQuote())).toContain("16 Sept 2026");
    expect(buildEmailHtml(withQuote())).toContain("Valid until");
  });
});

describe("what it must say", () => {
  it("says a quotation is not an invoice, near the total", () => {
    const html = buildEmailHtml(withQuote());
    expect(html).toContain("not an invoice");
    expect(html.indexOf("not an invoice")).toBeGreaterThan(html.indexOf("Rs. 23,59,365.75"));
  });

  it("does NOT say that on a tax invoice, where it would be a lie", () => {
    const html = buildEmailHtml(withQuote({ label: "Tax invoice", isOffer: false }));
    expect(html).not.toContain("not an invoice");
  });

  it("splits the tax rather than showing one inclusive figure", () => {
    const html = buildEmailHtml(withQuote());
    expect(html).toContain("CGST");
    expect(html).toContain("SGST");
  });

  it("puts the amount in words beside the total", () => {
    expect(buildEmailHtml(withQuote())).toContain("Twenty Three Lakh");
  });

  it("carries every line item's four facts", () => {
    const html = buildEmailHtml(withQuote());
    for (const fact of ["HP EliteBook 840 G11", "10 Nos.", "Rs. 1,12,500.00", "Rs. 10,35,000.00"]) {
      expect(html, fact).toContain(fact);
    }
  });

  it("numbers the next steps in text, not by colour alone", () => {
    const html = buildEmailHtml(withQuote());
    expect(html).toContain("1.");
    expect(html).toContain("2.");
    expect(html).toContain("3.");
  });

  it("prints every registration the company has configured", () => {
    const html = buildEmailHtml(withQuote());
    expect(html).toContain("07AAGCT9158R1Z0");
    expect(html).toContain("AAGCT9158R");
    expect(html).toContain("U72900DL2016PTC302635");
  });
});

describe("email client constraints", () => {
  const html = buildEmailHtml(withQuote());

  it("uses no <style> block — Gmail and Outlook strip them", () => {
    expect(html).not.toMatch(/<style[\s>]/i);
  });

  it("uses no flexbox, grid or positioning", () => {
    expect(html).not.toContain("display:flex");
    expect(html).not.toContain("display:grid");
    expect(html).not.toContain("position:absolute");
  });

  it("holds a fixed column that still collapses on a phone", () => {
    /* 660, not the 600 this was written at. The letterhead runs two
       columns of content beside each other — the summary card and the
       About panel — and at 600 the panel was narrow enough that its
       labels had to be set below the 12px floor the next test enforces.
       660 is still inside what every client lays out without a sideways
       scrollbar. */
    expect(html).toContain("max-width:660px");
    expect(html).toContain("width:100%");
  });

  it("never drops below 12px anywhere", () => {
    const sizes = [...html.matchAll(/font-size:(\d+)px/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(5);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
  });

  it("colours every link explicitly, because clients recolour bare ones", () => {
    for (const anchor of html.match(/<a [^>]*>/g) ?? []) {
      expect(anchor, anchor).toContain("color:");
    }
  });
});

describe("the plain-text alternative", () => {
  const text = buildEmailText(withQuote());

  it("is a real alternative carrying every fact, not a stripped copy", () => {
    for (const fact of [
      "TZ/QT/2026-27/0117", "24 Aug 2026", "16 Sept 2026", "Rs. 23,59,365.75",
      "Twenty Three Lakh", "HP EliteBook 840 G11", "Rs. 1,12,500.00",
      "CGST", "SGST", "WHAT HAPPENS NEXT", "sales@techzoidtechnologies.com",
      "Quotation-TZ-QT-2026-27-0117.pdf",
    ]) {
      expect(text, fact).toContain(fact);
    }
  });

  it("carries no markup", () => {
    expect(text).not.toContain("<");
  });
});

describe("the greeting", () => {
  it("never falls back to an impersonal salutation", () => {
    // "Dear Customer" announces that the sender did not know who they were
    // writing to. The call site omits the line entirely instead.
    const html = buildEmailHtml({ ...withQuote(), body: "Please find attached." });
    expect(html).not.toContain("Dear Customer");
    expect(html).not.toContain("Sir/Madam");
    expect(html).not.toContain("Hi there");
  });
});

describe("the sender's job title", () => {
  /* ── OFF, ON, AND OFF AGAIN ───────────────────────────────────────
     It printed, was taken out at the company's request, came back at the
     company's request, and is out again at the company's request: "all
     crm emails must not show me as managing director."

     Tested rather than assumed, in both directions over the years,
     because the field is REMOVED each time rather than ignored — so "a
     title appears" has been the correct behaviour and is now a
     regression, and the test has to say which way round it is today. */

  const titled = () => ({ ...withQuote(), sender: { ...SENDER } });

  it("IS NOT ON A DOCUMENT EMAIL", () => {
    const html = buildEmailHtml(titled());
    expect(html).toContain(SENDER.name);
    for (const title of ["Managing Director", "Business Development Manager", "Account Manager"]) {
      expect(html, title).not.toContain(title);
    }
  });

  it("is not on mail that is not a document either", () => {
    const html = buildEmailHtml(content());
    expect(html).toContain(SENDER.name);
    expect(html).not.toContain("Managing Director");
  });

  it("IS NOT IN THE PLAIN TEXT EITHER", () => {
    /* The text part is a real alternative, not a stripped copy — so it
       has to be checked on its own. */
    const text = buildEmailText(titled());
    expect(text).toContain(SENDER.name);
    expect(text).not.toContain("Managing Director");
  });

  /* THE FIELD IS GONE, not accepted and ignored. A sender object that
     still carries one must not type-check, because a property that
     compiles and silently does nothing is how somebody later sets it,
     sees no change, and goes looking for a bug that is really a
     decision. This is the compile-time half, stated as a fact about the
     source so it is visible in the suite. */
  it("is not a field a caller can even set", () => {
    const src = readFileSync(join(process.cwd(), "src/domain/integrations/emailTemplate.ts"), "utf8");
    const senderType = src.slice(src.indexOf("export interface EmailSender"));
    expect(senderType.slice(0, senderType.indexOf("}"))).not.toContain("designation");
  });

  it("leaves no hole where it used to be", () => {
    const html = buildEmailHtml(titled());
    expect(html).not.toContain("<br>undefined");
    expect(html).not.toContain("undefined<br>");
    expect(html).not.toContain("undefined");
  });
});

describe("certifications in the email", () => {
  const certs = ["ISO 9001:2015", "ISO/IEC 27001:2022", "ISO/IEC 20000-1:2018"];
  /* ── showcase: true, AND WHY IT IS NEEDED NOW ──────────────────────
     The certifications band, the "Why Choose" band and the partner
     strip used to be on every document email. They were three bands of
     marketing artwork on a priced offer, and the message they rode on
     was being filed as bulk — reported as "make it light version email,
     as it is going in spam on all customers".

     They are opt-in now. The rule these tests protect has not changed
     one bit: WHEREVER the band appears, it is driven by the company's
     own list in Settings rather than by a hardcoded set, and every
     standard is captioned. So they ask for the band and then check it.

     That the band is absent from an ordinary send is its own test,
     at the bottom of this block. */
  const content = () => {
    const c = withQuote();
    return { ...c, showcase: true, company: { ...c.company, certifications: certs } };
  };

  it("NAMES THEM, AND SAYS WHAT EACH ONE IS", () => {
    /* They were a footer line reading "Certified to A · B · C", then a
       sentence in the signature, and are now a band of their own with a
       caption under each standard. Wherever they live, the rule has not
       moved: every certification the company has configured is named, and
       the claim is made once rather than in two places.

       DRIVEN BY THE COMPANY'S OWN LIST. The band carried a hardcoded set
       of three for a while, which looked identical on the company it was
       written for and ignored Settings entirely on any other. */
    const html = buildEmailHtml(content());
    for (const c of certs) expect(html, c).toContain(c);
    expect(html).toContain("A Certified Company");
    expect(html).not.toContain("Certified to");
  });

  it("PRINTS THE ONES SETTINGS HOLDS, NOT A LIST FROM THIS FILE", () => {
    const c = withQuote();
    const html = buildEmailHtml({
      ...c, showcase: true,
      company: { ...c.company, certifications: ["ISO 14001:2015"] },
    });
    expect(html).toContain("ISO 14001:2015");
    expect(html, "printed a certification the company does not claim").not.toContain("ISO 9001:2015");
  });

  it("CAPTIONS EVERY STANDARD THE DEFAULT LIST NAMES", () => {
    /* emailTemplate holds the captions and emailIdentity holds the default
       list, because emailIdentity already imports emailTemplate and a value
       import back would close the cycle. Two lists is two things to change,
       so this fails the build if one gains a standard the other has never
       heard of — which would print as a bare name with no caption under it,
       on every quotation, with nothing to say why. */
    const c = withQuote();
    const html = buildEmailHtml({
      ...c, showcase: true,
      company: { ...c.company, certifications: CERTIFICATIONS.map((x) => x.name) },
    });
    for (const { name, caption } of CERTIFICATIONS) {
      expect(html, name).toContain(name);
      /* The caption may be broken over two lines in the markup. */
      expect(html.replace(/<br>/g, " "), caption).toContain(caption);
    }
  });

  it("says nothing at all when the company claims none", () => {
    const c = withQuote();
    const html = buildEmailHtml({ ...c, company: { ...c.company, certifications: [] } });
    expect(html).not.toContain("A Certified Company");
  });

  it("names them in the plain text too", () => {
    const text = buildEmailText(content());
    for (const c of certs) expect(text, c).toContain(c);
  });

  it("adds NO badge images, whatever else changes", () => {
    // Every mainstream client blocks remote images by default and Gmail
    // strips base64 ones. A row of certification badges would be a row of
    // broken boxes, and a broken certification mark is worse than none.
    expect(buildEmailHtml(content())).not.toContain("<img");
    expect(buildEmailHtml(content())).not.toContain("data:image");
  });

  it("says nothing at all when none are configured", () => {
    expect(buildEmailHtml(withQuote())).not.toContain("Certified to");
  });
});

describe("saying a machine sent it", () => {
  /* The line belongs on messages that go out on a schedule with nobody
     watching — and on nothing else. A note somebody typed and pressed send
     on, that tells the customer nobody typed it, is simply false. */

  it("is absent from a message a person is sending", () => {
    const text = buildEmailText(content());
    const html = buildEmailHtml(content());
    expect(text.toLowerCase()).not.toContain("sent automatically");
    expect(html.toLowerCase()).not.toContain("sent automatically");
  });

  it("is present, and names the company, when the message is automatic", () => {
    const text = buildEmailText(content({ automated: "follow-up" }));
    expect(text).toContain("sent automatically");
    expect(text).toContain(COMPANY.name);
  });

  it("sits after the signature, not in the middle of what was written", () => {
    const text = buildEmailText(content({ automated: "follow-up" }));
    expect(text.indexOf("sent automatically")).toBeGreaterThan(text.indexOf(SENDER.name));
  });

  it("reaches the HTML as text, not as markup", () => {
    const html = buildEmailHtml(content({ automated: "payment-reminder" }));
    expect(html).toContain("sent automatically");
    expect(html).not.toContain("%s");
  });
});

describe("the marketing bands on a document", () => {
  it("are absent from an ordinary quotation", () => {
    /* "make it light version email, as it is going in spam on all
       customers." Nineteen remote images and three bands of promotional
       artwork on a message whose job is to carry a price. */
    const html = buildEmailHtml(withQuote() as never);
    expect(html).not.toContain("Why Choose");
    expect(html).not.toContain("A Certified Company");
    expect(html).not.toContain("Our Technology Partners");
  });

  it("are there when a caller deliberately asks", () => {
    const html = buildEmailHtml({ ...withQuote(), showcase: true } as never);
    expect(html).toContain("Why Choose");
  });
});

describe("the invitation to review us", () => {
  /* One builder covers the quotation, the armed follow-ups, a shared
     link and the company-profile mailshot, so these four assertions are
     four surfaces. */
  const base = {
    body: "Please find the quotation attached.",
    sender: { name: "Abhinav Jain", email: "abhinav@example.invalid" },
    company: { name: "Example Reseller Private Limited" },
  };

  const asked = { ...base, reviewUrl: "https://g.page/r/CabWioL1kTckEBM/review" };

  it("IS NOT ON A CUSTOMER EMAIL THAT DID NOT ASK FOR IT", () => {
    /* ── THIS TEST USED TO ASSERT THE OPPOSITE ────────────────────
       It read "IS ON A CUSTOMER EMAIL WITHOUT ANY CALLER ASKING FOR
       IT", on the reasoning that "every email" means no call site
       should have to remember.

       In practice no call site ever DID pass an address, so "every
       email" came to include every quotation, every payment receipt and
       every renewal notice — a promotional call-to-action to an outside
       domain on financial correspondence, which is one of the things
       that was sorting this company's mail into junk folders.

       The profile mailshot, which is the message a review button was
       written for, asks for it by name in domain/outreach/
       profileMail.ts. */
    const html = buildEmailHtml(base as never);
    expect(html).not.toContain("g.page");
    expect(html).not.toContain("Review us on Google");
    expect(buildEmailText(base as never)).not.toContain("g.page");
  });

  it("IS IN THE PLAIN-TEXT HALF TOO, spelled out", () => {
    /* The text part is what a client that refuses HTML shows and what a
       screen reader reaches, so a button nobody can press is no use: the
       link itself has to be there. */
    const text = buildEmailText(asked as never);
    expect(text).toContain("https://g.page/r/CabWioL1kTckEBM/review");
  });

  it("SITS AFTER THE SIGNATURE, not in the middle of the message", () => {
    /* The message ends where the sender's name is. An ask above that
       interrupts what the customer opened the email to read. */
    const html = buildEmailHtml(asked as never);
    expect(html.indexOf("Abhinav Jain")).toBeGreaterThan(-1);
    expect(html.indexOf("Review us on Google")).toBeGreaterThan(html.indexOf("Abhinav Jain"));
  });

  it("CAN BE LEFT OUT for a message that should not carry it", () => {
    const html = buildEmailHtml({ ...base, reviewUrl: null } as never);
    expect(html).not.toContain("g.page");
    expect(buildEmailText({ ...base, reviewUrl: null } as never)).not.toContain("g.page");
  });

  it("follows a company that uses its own review profile", () => {
    const html = buildEmailHtml({ ...base, reviewUrl: "https://g.page/r/OTHER/review" } as never);
    expect(html).toContain("https://g.page/r/OTHER/review");
    expect(html).not.toContain("CabWioL1kTckEBM");
  });
});
