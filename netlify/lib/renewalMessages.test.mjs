import { describe, expect, it } from "vitest";
import { productLabel, renderOwnerDigest, renderRenewalEmail } from "./renewalMessages.mjs";
import { RENEWAL_STEPS } from "./renewalSchedule.mjs";

/**
 * The words of a renewal reminder. Every name, product and figure below is
 * invented.
 *
 * These emails go to CUSTOMERS automatically, at ten in the morning, with
 * nobody reading them first. The assertions that matter most are about what
 * must NOT be in them: a price nobody quoted, bank details on a message
 * about money that is not owed yet, or anything a customer's accounts team
 * could file as a tax document.
 */

const SUB = {
  product: "Creative Cloud for Teams",
  vendor: "Adobe",
  seats: 5,
  billing: "Annual",
  expiryDate: "2027-01-31",
  sellPrice: 184500,
  customerName: "Example Trading Co",
};

const CUSTOMER = { data: { company: "Example Trading Co", contact: "Mr. Verma", email: "buyer@example.invalid" } };
const SETTINGS = { companyName: "TechZoid Technologies Pvt. Ltd." };

const render = (step, over = {}) =>
  renderRenewalEmail({ sub: { ...SUB, ...over }, step, customer: CUSTOMER, settings: SETTINGS });

describe("what the customer's email must never contain", () => {
  it("NAMES NO PRICE, ON ANY STEP", () => {
    /* sellPrice is what they paid LAST time. A figure in an automatic email
       is a quotation they can hold us to, sent with nobody looking. */
    for (const step of RENEWAL_STEPS) {
      const m = render(step);
      const all = `${m.subject}\n${m.text}\n${m.html}`;
      expect(all, `step ${step}`).not.toContain("184500");
      expect(all, `step ${step}`).not.toContain("1,84,500");
      expect(all, `step ${step}`).not.toContain("184,500");
      expect(all, `step ${step}`).not.toMatch(/₹|\bINR\b|\bUSD\b/);
    }
  });

  it("CARRIES NO BANK DETAILS — nothing is owed yet", () => {
    /* A message about money that is not yet due but names an account is the
       shape of every payment-redirection fraud. */
    for (const step of RENEWAL_STEPS) {
      const all = `${render(step).text}\n${render(step).html}`.toLowerCase();
      for (const word of ["ifsc", "account no", "account number", "upi", "bank"]) {
        expect(all, `${step}: ${word}`).not.toContain(word);
      }
    }
  });

  it("DOES NOT READ AS AN INVOICE OR A TAX DOCUMENT", () => {
    for (const step of RENEWAL_STEPS) {
      const all = `${render(step).subject}\n${render(step).text}`.toLowerCase();
      for (const word of ["invoice", "gst", "gstin", "tax", "amount due", "payable"]) {
        expect(all, `${step}: ${word}`).not.toContain(word);
      }
    }
  });

  it("never tells the customer not to reply", () => {
    for (const step of RENEWAL_STEPS) {
      const all = `${render(step).text}`.toLowerCase();
      expect(all, String(step)).not.toContain("do not reply");
      expect(all, String(step)).not.toContain("noreply");
    }
  });
});

describe("what the customer's email does say", () => {
  it("SAYS A MACHINE SENT IT, and that a person will read a reply", () => {
    /* Without it, a renewal notice to a customer who renewed elsewhere
       reads as a supplier not paying attention. */
    const m = render(30);
    expect(m.text).toContain("sent automatically");
    expect(m.text).toContain("person will read it");
    expect(m.html).toContain("sent automatically");
  });

  it("NAMES THE PRODUCT AND THE DATE THE TERM ENDS", () => {
    const m = render(60);
    expect(m.text).toContain("Creative Cloud for Teams");
    expect(m.text).toContain("31 Jan 2027");
    expect(m.subject).toContain("Creative Cloud for Teams");
  });

  it("greets the contact, then the company, then the name on the subscription, then Sir/Madam", () => {
    /* FOUR STEPS, not three. The subscription row carries its own
       customerName, written when the licence was sold, and it is a better
       greeting than "Sir/Madam" on a record whose customer link has gone
       missing — which is the case this fallback exists for. */
    expect(render(30).text).toContain("Dear Mr. Verma");
    expect(renderRenewalEmail({
      sub: SUB, step: 30, customer: { data: { company: "Example Trading Co" } }, settings: SETTINGS,
    }).text).toContain("Dear Example Trading Co");
    expect(renderRenewalEmail({ sub: SUB, step: 30, customer: {}, settings: SETTINGS }).text)
      .toContain("Dear Example Trading Co");
    /* Only with nothing to go on anywhere does it give up. */
    expect(renderRenewalEmail({
      sub: { ...SUB, customerName: "" }, step: 30, customer: {}, settings: SETTINGS,
    }).text).toContain("Dear Sir/Madam");
  });

  it("GETS MORE URGENT AT SEVEN DAYS, and asks for a decision rather than money", () => {
    const week = render(7);
    expect(week.subject).toMatch(/week/);
    expect(week.text).toMatch(/no break in service/i);
    expect(week.text).toMatch(/confirm by reply/i);
    /* And the sixty-day one does not shout. */
    expect(render(60).subject).not.toMatch(/week/);
    expect(render(60).text).toMatch(/send a quotation for your approval/i);
  });

  it("SAYS SOMETHING DIFFERENT AT EACH STEP", () => {
    const subjects = RENEWAL_STEPS.map((s) => render(s).subject);
    const bodies = RENEWAL_STEPS.map((s) => render(s).text);
    expect(new Set(subjects).size).toBe(RENEWAL_STEPS.length);
    expect(new Set(bodies).size).toBe(RENEWAL_STEPS.length);
  });

  it("leaves out the seat count rather than printing a wrong one", () => {
    for (const seats of [undefined, 0, "", "many", -3]) {
      const m = renderRenewalEmail({ sub: { ...SUB, seats }, step: 30, customer: CUSTOMER, settings: SETTINGS });
      expect(m.text, String(seats)).not.toContain("Licences:");
    }
    expect(render(30).text).toContain("Licences: 5 users");
    expect(renderRenewalEmail({ sub: { ...SUB, seats: 1 }, step: 30, customer: CUSTOMER, settings: SETTINGS }).text)
      .toContain("Licences: 1 user");
  });

  it("REFUSES A STEP IT HAS NO WORDING FOR, rather than sending a blank", () => {
    expect(() => render(45)).toThrow(/no renewal step/i);
  });

  it("escapes a customer name with HTML in it", () => {
    const m = renderRenewalEmail({
      sub: SUB, step: 30, settings: SETTINGS,
      customer: { data: { company: '<script>alert(1)</script>' } },
    });
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
  });
});

describe("naming the product", () => {
  it("DOES NOT REPEAT THE VENDOR when the product already names it", () => {
    /* "Microsoft Microsoft 365 Business Standard" reads as a mail merge
       that went wrong, and a customer trusts the rest of it less. */
    expect(productLabel({ vendor: "Microsoft", product: "Microsoft 365 Business Standard" }))
      .toBe("Microsoft 365 Business Standard");
    expect(productLabel({ vendor: "Adobe", product: "Creative Cloud for Teams" }))
      .toBe("Adobe Creative Cloud for Teams");
  });

  it("falls back to something true rather than empty", () => {
    expect(productLabel({ vendor: "Autodesk" })).toBe("Autodesk");
    expect(productLabel({})).toBe("your licences");
  });
});

describe("the account owner's digest", () => {
  const item = (over = {}) => ({
    sub: SUB, step: 30, customerName: "Example Trading Co", channels: ["email"], blocked: [], ...over,
  });

  it("SENDS NOTHING ON A QUIET MORNING", () => {
    /* Most mornings nothing is due. A daily "nothing to report" is the
       fastest way to teach somebody to filter the sender. */
    expect(renderOwnerDigest([], "2026-12-02", SETTINGS)).toBeNull();
  });

  it("IS ONE EMAIL FOR THE WHOLE MORNING, soonest first", () => {
    const d = renderOwnerDigest([
      item({ step: 60, customerName: "Sixty Ltd" }),
      item({ step: 7, customerName: "Seven Ltd" }),
      item({ step: 30, customerName: "Thirty Ltd" }),
    ], "2026-12-02", SETTINGS);
    expect(d.text.indexOf("Seven Ltd")).toBeLessThan(d.text.indexOf("Thirty Ltd"));
    expect(d.text.indexOf("Thirty Ltd")).toBeLessThan(d.text.indexOf("Sixty Ltd"));
  });

  it("LEADS WITH THE URGENT COUNT in the subject when something expires this week", () => {
    expect(renderOwnerDigest([item({ step: 7 }), item({ step: 60 })], "2026-12-02", SETTINGS).subject)
      .toBe("1 renewal expiring within a week");
    expect(renderOwnerDigest([item({ step: 60 }), item({ step: 30 })], "2026-12-02", SETTINGS).subject)
      .toBe("2 renewals coming up");
  });

  it("SAYS WHICH CHANNEL THE CUSTOMER WAS ACTUALLY TOLD ON", () => {
    /* Before ringing a customer, the first thing the salesperson needs is
       whether that customer has already had an email this morning. */
    const d = renderOwnerDigest([item({ channels: ["email", "WhatsApp"] })], "2026-12-02", SETTINGS);
    expect(d.text).toContain("told by email and WhatsApp");
  });

  it("SHOUTS WHEN THE CUSTOMER WAS NOT TOLD AT ALL, and why", () => {
    /* A renewal that reached nobody because the customer has no email
       address on file is a thing only the owner can fix — so it must not
       read the same as a reminder that went out. */
    const d = renderOwnerDigest(
      [item({ channels: [], blocked: ["no email address on the customer"] })], "2026-12-02", SETTINGS);
    expect(d.text).toContain("NOT TOLD");
    expect(d.text).toContain("no email address on the customer");
    expect(d.html).toContain("Not told");
    /* Red, not grey: it is the one row on the page that needs doing. */
    expect(d.html).toContain("#b42318");
  });

  it("DOES NOT CLAIM EVERYTHING WAS SENT WHEN SOMETHING WAS NOT", () => {
    /* The closing line used to read "these reminders went to the customer
       automatically" on every digest — including one whose rows say NOT
       TOLD in red, so the last sentence contradicted the list directly
       above it. Caught by looking at the rendered email, not by a test. */
    const mixed = renderOwnerDigest([
      item({ step: 7, channels: ["email"] }),
      item({ step: 60, channels: [], blocked: ["no email address on the customer"] }),
    ], "2026-12-02", SETTINGS);
    expect(mixed.text).toContain("except 1");
    expect(mixed.text).toContain("reached nobody");
    expect(mixed.html).toContain("except 1");

    const none = renderOwnerDigest([
      item({ channels: [], blocked: ["no email address on the customer"] }),
    ], "2026-12-02", SETTINGS);
    expect(none.text).toContain("None of these reached the customer");
    expect(none.text).not.toContain("went to the customer automatically");

    /* And when everything did go, it still says so plainly. */
    const allSent = renderOwnerDigest([item(), item({ step: 60 })], "2026-12-02", SETTINGS);
    expect(allSent.text).toContain("went to the customer automatically");
    expect(allSent.text).not.toContain("except");
  });

  it("names the customer rather than printing an empty space", () => {
    const d = renderOwnerDigest([item({ customerName: "" })], "2026-12-02", SETTINGS);
    expect(d.text).toContain("Customer not named on the record");
  });

  it("says the CRM sent it, so it is not mistaken for a colleague's email", () => {
    expect(renderOwnerDigest([item()], "2026-12-02", SETTINGS).text).toContain("Nobody typed this message");
  });

  it("escapes a customer name with HTML in it", () => {
    const d = renderOwnerDigest([item({ customerName: '<img src=x onerror=1>' })], "2026-12-02", SETTINGS);
    expect(d.html).not.toContain("<img src=x");
    expect(d.html).toContain("&lt;img");
  });
});

describe("what the reminder carries on its face", () => {
  const sub = { product: "Substance 3D Collection", vendor: "Adobe", seats: 12, billing: "Annual", expiryDate: "2027-01-06" };
  const customer = { data: { company: "Example Trading Co", contact: "Mr. Verma" } };

  it("USES THE COMPANY'S OWN NAME, not a name baked into the code", () => {
    /* This read settings.companyName, which is a field on PAYMENT TRACKER
       settings — a different table from the company settings row the job
       loads. So it was always undefined and every reminder went out under
       the hardcoded fallback, whatever the company had configured. */
    const m = renderRenewalEmail({
      sub, step: 30, customer,
      settings: { company: { name: "Example Reseller Private Limited" } },
    });
    expect(m.html).toContain("Example Reseller Private Limited");
    expect(m.html).not.toContain("TechZoid Technologies Pvt. Ltd.");
    expect(m.text).toContain("Example Reseller Private Limited");
  });

  it("still names somebody when the company settings are empty", () => {
    const m = renderRenewalEmail({ sub, step: 30, customer, settings: {} });
    expect(m.html).toContain("TechZoid Technologies");
  });

  it("NEVER PUTS A data: URI IN AN EMAIL, which Gmail strips", () => {
    /* A logo uploaded in Settings is stored as a data URI. Printed into an
       email it arrives as an empty box, having looked perfect on the
       Settings screen — public/brand/README.md says so in as many words. */
    const m = renderRenewalEmail({
      sub, step: 30, customer,
      settings: { company: { name: "Example", logo: "data:image/png;base64,AAAA" } },
    });
    expect(m.html).not.toContain("data:image");
  });

  it("uses an https logo somebody pointed at deliberately", () => {
    const m = renderRenewalEmail({
      sub, step: 30, customer,
      settings: { company: { name: "Example", logo: "https://cdn.example.invalid/logo.png" } },
    });
    expect(m.html).toContain("https://cdn.example.invalid/logo.png");
  });

  it("SHOWS NO LOGO rather than a broken one when the site address is unset", () => {
    const saved = process.env.CRM_PUBLIC_URL;
    delete process.env.CRM_PUBLIC_URL;
    try {
      const m = renderRenewalEmail({ sub, step: 30, customer, settings: { company: { name: "Example" } } });
      expect(m.html).not.toContain("<img");
    } finally {
      if (saved === undefined) delete process.env.CRM_PUBLIC_URL; else process.env.CRM_PUBLIC_URL = saved;
    }
  });

  it("serves the brand logo from the site when one is configured", () => {
    const saved = process.env.CRM_PUBLIC_URL;
    process.env.CRM_PUBLIC_URL = "https://crm.example.invalid";
    try {
      const m = renderRenewalEmail({ sub, step: 30, customer, settings: { company: { name: "Example" } } });
      expect(m.html).toContain("https://crm.example.invalid/brand/company-logo.png");
    } finally {
      if (saved === undefined) delete process.env.CRM_PUBLIC_URL; else process.env.CRM_PUBLIC_URL = saved;
    }
  });

  it("PUTS THE COUNTDOWN WHERE IT IS READ FIRST", () => {
    /* The one thing the reader needs before deciding whether to keep
       reading. At seven days it is the difference between acting today and
       finding out on Monday. */
    expect(renderRenewalEmail({ sub, step: 7, customer, settings: {} }).html).toContain("Expires in 7 days");
    expect(renderRenewalEmail({ sub, step: 30, customer, settings: {} }).html).toContain("Renews in 30 days");
    expect(renderRenewalEmail({ sub, step: 60, customer, settings: {} }).html).toContain("Renews in 60 days");
  });

  it("carries the renewal's own details", () => {
    const html = renderRenewalEmail({ sub, step: 30, customer, settings: {} }).html;
    for (const fact of ["Substance 3D Collection", "12 users", "Annual", "Adobe", "06 Jan 2027"]) {
      expect(html, fact).toContain(fact);
    }
  });

  it("STILL NAMES NO PRICE AND NO BANK DETAILS", () => {
    /* The restrictions the wording was written under, which a redesign is
       exactly the kind of change that quietly drops. A renewal price is
       not known here, and a message about money not yet due that carries
       account numbers is the shape of every payment-redirection fraud. */
    const html = renderRenewalEmail({
      sub: { ...sub, sellPrice: 513000 }, step: 30, customer,
      settings: { company: { name: "Example" }, bankName: "HDFC", accountNumber: "50200559824 57" },
    }).html;
    expect(html).not.toContain("513000");
    expect(html).not.toContain("50200559824");
    expect(html.toLowerCase()).not.toContain("invoice");
    expect(html.toLowerCase()).not.toContain("account number");
  });
});

describe("the invitation to review us", () => {
  const sub = { product: "Substance 3D Collection", vendor: "Adobe", seats: 12, expiryDate: "2027-01-06" };
  const customer = { data: { company: "Example Trading Co", contact: "Mr. Verma" } };

  it("IS ON THE CUSTOMER'S REMINDER, in both halves of the message", () => {
    const m = renderRenewalEmail({ sub, step: 30, customer, settings: { company: { name: "Example" } } });
    expect(m.html).toContain("https://g.page/r/CabWioL1kTckEBM/review");
    expect(m.html).toContain("Review us on Google");
    /* The plain-text part is a real alternative, not a stripped copy, so
       the link is spelled out rather than hidden behind a button. */
    expect(m.text).toContain("https://g.page/r/CabWioL1kTckEBM/review");
  });

  it("IS NEVER ON THE OWNER'S DIGEST", () => {
    /* Internal mail to our own salesperson, listing other customers'
       renewals. There is nobody there to review us, and the ask would read
       as the CRM having lost track of who it is writing to. */
    const d = renderOwnerDigest(
      [{ sub, step: 30, customerName: "Example Trading Co", channels: ["email"], blocked: [] }],
      "2026-12-03",
      { company: { name: "Example" } },
    );
    expect(d.html).not.toContain("g.page");
    expect(d.html).not.toContain("Review us on Google");
    expect(d.text).not.toContain("g.page");
  });

  it("a company can switch it off", () => {
    const m = renderRenewalEmail({
      sub, step: 30, customer,
      settings: { company: { name: "Example" }, reviewInvite: false },
    });
    expect(m.html).not.toContain("g.page");
    expect(m.text).not.toContain("g.page");
  });

  it("a company can point it at its own profile", () => {
    const m = renderRenewalEmail({
      sub, step: 30, customer,
      settings: { company: { name: "Example" }, reviewUrl: "https://g.page/r/OTHER/review" },
    });
    expect(m.html).toContain("https://g.page/r/OTHER/review");
    expect(m.html).not.toContain("CabWioL1kTckEBM");
  });
});

describe("the letterhead on a renewal reminder", () => {
  /**
   * A customer gets a quotation and, weeks later, a reminder that the
   * licences on it are coming up for renewal. On two different
   * letterheads that is the company looking like two companies — so this
   * reminder is built from the same letterhead the quotation email is,
   * and netlify/lib/letterhead.test.mjs is what stops the two copies of
   * it drifting apart.
   */
  const SETTINGS = {
    company: {
      name: "TechZoid Technologies Private Limited",
      address: "407, 4th Floor, Pearl Business Park", city: "New Delhi", state: "Delhi",
      pincode: "110034", gstin: "07AAGCT9158R1Z0", pan: "AAGCT9158R",
      cin: "U72900DL2016PTC302635",
    },
    uaeOffice: { address: "Free Zone C1 Building,\nAjman, UAE" },
  };
  const SUB = {
    product: "Microsoft 365 Business Premium", vendor: "Microsoft",
    seats: 25, term: "1 Year", expiryDate: "2027-02-05",
  };
  const mail = (step = 60) => renderRenewalEmail({
    sub: SUB, step, customer: { contact: "Rahul Dubey", company: "ABC Private Limited" },
    settings: SETTINGS,
  }).html;

  it("CARRIES THE LETTERHEAD, BOTH OFFICES AND THE REGISTRATIONS", () => {
    const html = mail();
    expect(html).toContain("Your Technology");
    expect(html).toContain("India Office");
    expect(html).toContain("UAE Office");
    expect(html).toContain("07AAGCT9158R1Z0");
    expect(html).toContain("U72900DL2016PTC302635");
  });

  it("STILL MARKS THE STEP IN ITS OWN COLOUR", () => {
    /* The one thing a reminder has that a quotation does not. Sixty days
       reading the same as seven is the whole point of the schedule being
       three steps, and a letterhead is not a reason to lose it. */
    expect(mail(60)).toContain("#1f4fd1");
    expect(mail(30)).toContain("#b54708");
    expect(mail(7)).toContain("#b42318");
  });

  it("keeps everything the reminder is for", () => {
    const html = mail();
    expect(html).toContain("Microsoft 365 Business Premium");
    expect(html).toContain("Rahul Dubey");
    /* No price, ever — see the note at the top of renewalMessages.mjs. */
    expect(html).not.toMatch(/₹|Rs\./);
  });
});
