import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildEmailHtml, buildEmailText } from "../integrations/emailTemplate";
import { messageFor, recipientsFromCustomers } from "./profileMail";
import {
  MAILSHOTS, NEW_YEAR_BODY, NEW_YEAR_SUBJECT, newYearGreeting,
} from "./newYearMail";

const sender = { name: "Abhinav", designation: "Director", email: "a@techzoidtechnologies.com", phone: "" };
const company = { name: "TechZoid Technologies Private Limited", addressLines: ["New Delhi"] };

const draftFor = (greeting: ReturnType<typeof newYearGreeting> | null) => ({
  subject: NEW_YEAR_SUBJECT,
  body: NEW_YEAR_BODY,
  sender,
  company,
  attachmentName: null,
  greeting,
  /* What the screen sends for a greeting. */
  highlights: null,
  forwardNote: null,
  reviewUrl: null,
});

const oneRecipient = recipientsFromCustomers(
  [{ id: "c1", company: "Acme Pvt Ltd", contact: "Ravi", email: "ravi@acme.example" }],
  { name: sender.name, designation: sender.designation, email: sender.email },
);
const ravi = oneRecipient.recipients[0]!;

describe("the greeting's words", () => {
  it("names the sending arm rather than hard-coding one", () => {
    /* The Emirates customers must see the F.Z.E and the Indian customers
       the Private Limited, from one subject line. */
    expect(NEW_YEAR_SUBJECT).toContain("{{sender_company}}");
    expect(NEW_YEAR_SUBJECT).not.toContain("Private Limited");
    expect(NEW_YEAR_SUBJECT).not.toContain("F.Z.E");
  });

  it("says the year the greeting is for", () => {
    expect(NEW_YEAR_SUBJECT).toContain("2027");
    expect(NEW_YEAR_BODY).toContain("2027");
  });

  it("asks for nothing", () => {
    /* A new-year wish with a sales line stapled to it is a sales mail
       wearing a greeting, and it reads as one. */
    expect(NEW_YEAR_BODY).not.toMatch(/quot|renew|offer|discount|requirement|get in touch/i);
  });

  it("thanks them for the year behind, which is the point of sending it", () => {
    expect(NEW_YEAR_BODY).toMatch(/thank you/i);
  });
});

describe("the artwork", () => {
  it("is an absolute https URL, because an email leaves the building", () => {
    const g = newYearGreeting("https://crm.ttpldelhi.com");
    expect(g.banner?.src).toBe("https://crm.ttpldelhi.com/email/new-year-2027-flyer.jpg");
  });

  it("falls back to the live site rather than mailing a picture on localhost", () => {
    const g = newYearGreeting("http://localhost:5173");
    expect(g.banner?.src).toBe("https://crm.ttpldelhi.com/email/new-year-2027-flyer.jpg");
  });

  it("is actually in public/, not just named", () => {
    /* The signature strip once pointed at a path with nothing behind it,
       and every customer got a broken-image icon. A path is not artwork. */
    const g = newYearGreeting("https://crm.ttpldelhi.com");
    const path = new URL(g.banner!.src).pathname;
    expect(() => readFileSync(`public${path}`)).not.toThrow();
  });

  it("is where the standalone flyer page points too", () => {
    /* public/brand/new-year-2027.html is the copy sent by hand, from
       Outlook. It names the artwork by absolute URL, so moving the file
       breaks it silently — which is exactly what happened once. */
    const page = readFileSync("public/brand/new-year-2027.html", "utf8");
    const src = page.match(/src="https:\/\/crm\.ttpldelhi\.com(\/[^"]+\.jpg)"/)?.[1];
    expect(src, "the page must name the artwork").toBeTruthy();
    expect(() => readFileSync(`public${src}`)).not.toThrow();
  });

  it("stays small enough to arrive", () => {
    const bytes = readFileSync("public/email/new-year-2027-flyer.jpg").length;
    expect(bytes).toBeLessThan(400 * 1024);
  });
});

describe("the message that actually goes out", () => {
  const msg = messageFor(draftFor(newYearGreeting("https://crm.ttpldelhi.com")) as never, ravi);

  it("greets the person by name", () => {
    expect(msg.message).toMatch(/Ravi/);
  });

  it("carries the greeting in words as well as in the picture", () => {
    /* THE WHOLE REASON THE BODY REPEATS THE FLYER. Outlook blocks images
       by default; an image-only greeting arrives there as a white box. */
    expect(msg.message).toMatch(/happy and successful new year/i);
    expect(msg.message).toMatch(/2027/);
  });

  it("shows the flyer to a client that does load pictures", () => {
    expect(msg.html).toContain("/email/new-year-2027-flyer.jpg");
  });

  it("carries none of the pitch the profile mail carries", () => {
    /* CHECKED ON THE RENDERED EMAIL, not on the screen's wiring. The
       wiring test passed while all three of these were still printing:
       asserting that a prop is set is not the same as asserting the
       customer does not receive the block. */
    expect(msg.html).not.toMatch(/WHY WORK WITH US/i);
    expect(msg.html).not.toMatch(/ISO 9001/);
    expect(msg.html).not.toMatch(/pass this on/i);
    expect(msg.html).not.toMatch(/Review us on Google/i);
    expect(msg.html).not.toMatch(/How did we do/i);
  });

  it("says the same in the plain-text part", () => {
    expect(msg.message).not.toMatch(/ISO 9001/);
    expect(msg.message).not.toMatch(/pass this on/i);
    expect(msg.message).not.toMatch(/review/i);
  });

  it("still keeps the sender's own signature", () => {
    /* Stripping the pitch must not strip the person sending it. */
    expect(msg.html).toContain("Abhinav");
  });

  it("promises no attachment, because none is coming", () => {
    /* The template prints an "Attached:" line from attachmentName. Left
       set on a greeting it would promise a file that never arrives. */
    expect(msg.html).not.toMatch(/Attached:/);
    expect(msg.message).not.toMatch(/attached/i);
  });
});

describe("the two mailshots", () => {
  it("offers the profile and the greeting, and only the greeting attaches nothing", () => {
    expect(MAILSHOTS.map((m) => m.id)).toEqual(["profile", "new-year"]);
    expect(MAILSHOTS.find((m) => m.id === "profile")?.attaches).toBe(true);
    expect(MAILSHOTS.find((m) => m.id === "new-year")?.attaches).toBe(false);
  });

  it("says what each one sends, since picking one overwrites what is typed", () => {
    for (const m of MAILSHOTS) {
      expect(m.hint.length, m.id).toBeGreaterThan(10);
    }
  });
});

describe("the profile mailshot is untouched", () => {
  it("still carries its credentials, forward line and review button", () => {
    /* The three became optional for the greeting's sake. Omitted, every
       existing caller must get exactly what it got before — undefined
       means "the usual", not "off". */
    const msg = messageFor({
      subject: "x", body: "y", sender, company, attachmentName: "profile.pdf",
    } as never, ravi);
    expect(msg.html).toMatch(/WHY WORK WITH US/i);
    expect(msg.html).toMatch(/pass this on/i);
    expect(msg.html).toMatch(/Review us on Google|How did we do/i);
  });
});

describe("an email with no greeting is unchanged", () => {
  it("prints no banner when there is none", () => {
    const html = buildEmailHtml({ body: "Hello.", sender, company, greeting: null });
    expect(html).not.toContain("new-year-2027");
    expect(buildEmailText({ body: "Hello.", sender, company, greeting: null })).not.toMatch(/2027/);
  });
});
