import { describe, expect, it } from "vitest";
import { buildEmailHtml, buildEmailText, type EmailContent } from "./emailTemplate";

/**
 * The Arabic on the email that carries an Arabic document.
 *
 * The PDFs went bilingual months ago. The covering email did not, so a
 * UAE customer opened an English message holding an Arabic quotation.
 *
 * WHAT IS TRANSLATED is the fixed furniture only — the names of the
 * totals, the column headings, the summary rows — from the same table
 * the PDF reads. WHAT IS NOT is everything a person typed: the covering
 * note, the item descriptions, the company and customer names. Those
 * print exactly as typed, in whatever language they were typed in.
 * Machine-translating a product description onto a message that commits
 * the company to a price would be inventing words and putting them in
 * TechZoid's mouth.
 */

const COMPANY = {
  name: "TECHZOID TECHNOLOGIES - F.Z.E",
  address: "Ajman Free Zone", city: "Ajman", country: "United Arab Emirates",
  email: "accounts@techzoid.ae", phone: "+971 58 939 7239", website: "www.techzoid.ae",
} as any;

const SENDER = { name: "Abhinav Jain", email: "accounts@techzoid.ae" } as any;

const quote = (arabic: boolean) => ({
  label: "Quotation",
  number: "TZ/QT/2026-27/0353",
  date: "28 Dec 2026",
  validLabel: "Valid Until",
  validUntil: "11 Jan 2027",
  items: [{ desc: "Autodesk AutoCAD — 1 year", qty: "1 User", rate: "AED 4,500.00", total: "AED 4,500.00" }],
  moneyRows: [["Subtotal", "AED 4,500.00"]] as Array<[string, string]>,
  grand: "AED 4,500.00",
  grandWords: "Four thousand five hundred dirhams only",
  isOffer: true,
  arabic,
});

const content = (arabic: boolean): EmailContent => ({
  body: "Dear Mr Khalid,\n\nPlease find our quotation attached.",
  sender: SENDER, company: COMPANY, quotation: quote(arabic) as any,
});

const html = (arabic: boolean) => buildEmailHtml(content(arabic));
const text = (arabic: boolean) => buildEmailText(content(arabic));

describe("with Arabic off, nothing changes at all", () => {
  /* The guard on every other test here: a message to an Indian customer
     must come out byte-for-byte as it did before any of this. */
  it("puts no Arabic on an English document's email", () => {
    expect(html(false)).not.toMatch(/[\u0600-\u06FF]/);
    expect(text(false)).not.toMatch(/[\u0600-\u06FF]/);
  });

  it("writes no rtl markup", () => {
    expect(html(false)).not.toContain('dir="rtl"');
  });
});

describe("with Arabic on, the furniture is bilingual", () => {
  it("names the document in both languages", () => {
    expect(html(true)).toContain("عرض سعر");
  });

  it("translates the names of the totals", () => {
    expect(html(true)).toContain("المجموع الفرعي");  // Subtotal
    expect(html(true)).toContain("الإجمالي");        // Total
  });

  it("translates the column headings", () => {
    expect(html(true)).toContain("الصنف");  // Item
    expect(html(true)).toContain("المبلغ"); // Amount
  });

  it("translates the summary rows", () => {
    expect(html(true)).toContain("تاريخ الإصدار"); // Date of Issue
    expect(html(true)).toContain("صالح حتى");      // Valid Until
  });

  /* ── THE LINE THAT PROTECTS THE COMPANY ────────────────────────────
     It is what stops a quotation being filed as an invoice, paid, or
     entered as tax payable. A UAE finance clerk who reads Arabic and not
     English gets no warning at all from the English alone, so this one
     sentence is translated where no other prose is. */
  it("warns that this is not an invoice, in Arabic too", () => {
    expect(html(true)).toContain("هذا عرض سعر وليس فاتورة");
  });

  /* EVERY piece of Arabic, not merely some of it. An earlier version of
     this test asked only whether the word dir="rtl" appeared anywhere in
     the message — and the caveat's own div satisfied it, so stripping
     the marking off all the LABELS left the test green. Mutation found
     that; this is the replacement. Unmarked Arabic beside a figure is
     how a total gets rendered against the wrong row. */
  it("marks every piece of Arabic right-to-left", () => {
    const out = html(true);
    const tags = out.match(/<(?:span|div|td|th)[^>]*>[^<]*[\u0600-\u06FF][^<]*/g) ?? [];
    expect(tags.length).toBeGreaterThan(4);
    for (const t of tags) expect(t).toContain('dir="rtl"');
  });

  /* Marking the whole card RTL would flip the money columns, and a
     right-aligned column of figures beside a left-aligned one is how a
     total gets read against the wrong row. */
  it("does not flip the card, only the Arabic inside it", () => {
    expect(html(true)).not.toMatch(/<table[^>]*dir="rtl"/);
  });
});

describe("what is never translated", () => {
  it("prints the covering note exactly as typed", () => {
    expect(html(true)).toContain("Dear Mr Khalid");
    expect(html(true)).toContain("Please find our quotation attached.");
  });

  /* THE ONE THAT MATTERS MOST. A description is what the company is
     selling at that price. Translating it would be putting words in
     TechZoid's mouth on a document that commits them to a figure. */
  it("prints item descriptions exactly as typed", () => {
    expect(html(true)).toContain("Autodesk AutoCAD — 1 year");
  });

  it("leaves money as formatted, in both languages", () => {
    expect(html(true)).toContain("AED 4,500.00");
    expect(html(true)).toContain("Four thousand five hundred dirhams only");
  });
});

describe("the plain-text alternative", () => {
  /* Not a courtesy copy: it is what a screen reader reads and what a
     client with HTML off displays, and a reader who needs the Arabic is
     no less likely to be one of those. */
  it("carries the Arabic too", () => {
    expect(text(true)).toMatch(/[\u0600-\u06FF]/);
    expect(text(true)).toContain("هذا عرض سعر وليس فاتورة");
  });

  it("names the totals in both languages", () => {
    expect(text(true)).toContain("المجموع الفرعي");
    expect(text(true)).toContain("الإجمالي");
  });

  it("still prints what was typed, untouched", () => {
    expect(text(true)).toContain("Autodesk AutoCAD — 1 year");
  });
});

describe("a label nobody has translated", () => {
  /* The rule the whole design rests on: an unknown label loses its
     Arabic rather than gaining somebody else's. An admin who renames
     "Subtotal" in Settings gets English, not the Arabic for the name it
     used to have. */
  it("prints English alone rather than guessing", () => {
    const renamed = content(true);
    (renamed.quotation as any).moneyRows = [["Handling and courier", "AED 90.00"]];
    const out = buildEmailHtml(renamed);
    expect(out).toContain("Handling and courier");
    /* The furniture around it is still bilingual, so this is a missing
       translation and not Arabic being switched off wholesale. */
    expect(out).toContain("الإجمالي");
  });
});
