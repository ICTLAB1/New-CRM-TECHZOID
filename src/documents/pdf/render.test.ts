import { describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";
import { jsPDF } from "jspdf";
import { renderDocumentPdf } from "./render";
import { buildDocumentModel } from "../../domain/documents/model";
import { DEFAULT_DOC_TEMPLATE } from "../../domain/documents/template";
import { computeDocument } from "../../domain/tax/compute";
import { scanMatrix } from "../../domain/documents/scanCode";
import { DOC_PARTNERS, DOC_PARTNERS_ROW } from "../../assets/docBands";
import { PURCHASE_ORDER_TERMS } from "../../domain/documents/terms";

/**
 * WHAT IS ACTUALLY ON THE PAGE.
 *
 * The bug this exists to stop: a proforma printed neither its terms nor its
 * payment instructions for months, while every test passed. The model built
 * both — and was asserted to have built both — and no renderer ever read
 * them. Asking the model what it produced could not have caught it. Only
 * asking the PDF could.
 *
 * jsPDF compresses its content streams, so they are inflated here. It is a
 * dozen lines and it is the difference between testing a page and testing
 * an intention.
 */

/** The inflated content streams, exactly as written — escapes intact. */
function pdfStreams(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes);
  let out = "";
  let at = 0;
  for (;;) {
    const start = raw.indexOf("stream", at);
    if (start < 0) break;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    /* Past "stream" and its line ending. */
    let from = start + 6;
    while (raw[from] === 0x0d || raw[from] === 0x0a) from += 1;
    try {
      out += inflateSync(raw.subarray(from, end)).toString("latin1");
    } catch {
      out += raw.subarray(from, end).toString("latin1");
    }
    at = end + 9;
  }
  return out;
}

/** jsPDF writes text as (escaped literal) Tj — unescape the few that
 *  matter so a clause with a bracket in it still matches. */
const unescapePdf = (text: string): string => text.replace(/\\([()\\])/g, "$1");

/** Every text run in the rendered PDF, in one string. */
function pdfText(bytes: Uint8Array): string {
  return unescapePdf(pdfStreams(bytes));
}

/** Content streams that look like pages — every page carries the closing
 *  line and a page number, so every page stream has text in it. */
const pageStreams = (bytes: Uint8Array): string[] => {
  const raw = Buffer.from(bytes);
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const start = raw.indexOf("stream", at);
    if (start < 0) break;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    let from = start + 6;
    while (raw[from] === 0x0d || raw[from] === 0x0a) from += 1;
    let text: string;
    try { text = inflateSync(raw.subarray(from, end)).toString("latin1"); } catch { text = ""; }
    if (text.includes(" Tj")) out.push(text);
    at = end + 9;
  }
  return out;
};

/** Every text run in order, as drawn. Joined with single spaces this
 *  reconstructs a paragraph, which is how the hand-rolled wrap on the
 *  terms page is checked for dropped or repeated words. */
function pdfRuns(bytes: Uint8Array): string[] {
  /* Read BEFORE unescaping: a clause containing "(PO)" is written with
     its brackets escaped, and unescaping first would end the literal
     early and silently drop the rest of the clause. */
  const stream = pdfStreams(bytes);
  const runs: string[] = [];
  const re = /\(((?:[^()\\]|\\.)*)\)\s*Tj/g;
  for (let m = re.exec(stream); m; m = re.exec(stream)) runs.push(unescapePdf(m[1]!));
  return runs;
}

const TERMS = [
  "Prices are exclusive of applicable GST unless stated otherwise.",
  "All disputes shall be subject to the jurisdiction of the courts at New Delhi.",
];

const doc = {
  number: "TZ/PI/2026-27/0007", date: "2026-11-05", validUntil: "2026-11-20",
  billName: "ABC Private Limited", billAddress: "123, Business Park, Noida",
  billState: "Uttar Pradesh", billCountry: "India", billGstin: "09AABCA1234A1Z5",
  taxType: "gst", currency: "INR", terms: TERMS,
  items: [{ id: "1", desc: "Microsoft 365 Business Standard", qty: 25, unit: "lic", rate: 12744, gst: 18 }],
  advancePercent: 100,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

const settings = {
  company: { name: "TechZoid Technologies Private Limited", gstin: "07AAGCT9158R1Z0" },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

const modelFor = (docType: "quotation" | "proforma" | "invoice" | "purchase_order") => {
  const totals = computeDocument(doc, "Delhi");
  const model = buildDocumentModel({
    doc, settings, totals, docType, template: DEFAULT_DOC_TEMPLATE,
    bankAccount: { name: "HDFC Bank Ltd", accountName: "TechZoid", account: "50200045678901", ifsc: "HDFC0000123" },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  return { model, rows: totals.rows };
};

const render = (docType: "quotation" | "proforma" | "invoice" | "purchase_order") => {
  const totals = computeDocument(doc, "Delhi");
  const model = buildDocumentModel({
    doc, settings, totals, docType, template: DEFAULT_DOC_TEMPLATE,
    bankAccount: { name: "HDFC Bank Ltd", accountName: "TechZoid", account: "50200045678901", ifsc: "HDFC0000123" },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  return pdfText(new Uint8Array(renderDocumentPdf({ model, rows: totals.rows }).output("arraybuffer")));
};

describe("what the PDF actually carries", () => {
  it("prints the terms on a proforma invoice", () => {
    /* THE REGRESSION, in one assertion. */
    const text = render("proforma");
    for (const clause of TERMS) expect(text).toContain(clause);
    expect(text).toContain("TERMS & CONDITIONS");
  });

  it("prints a proforma's payment instructions too", () => {
    /* They were lost by the same mechanism, and they are the point of a
       proforma: it exists to be paid against. */
    expect(render("proforma")).toContain("Kindly make the payment as per the bank details mentioned.");
  });

  it("keeps the bank details on a proforma, which is what its terms column is for", () => {
    /* The reason a proforma's terms print below rather than beside the
       summary. If they ever move back into that column, this fails. */
    const text = render("proforma");
    expect(text).toContain("50200045678901");
    expect(text).toContain("HDFC0000123");
  });

  it("still prints the terms on a quotation, in its own column", () => {
    const text = render("quotation");
    for (const clause of TERMS) expect(text).toContain(clause);
  });

  it("prints the terms on a tax invoice", () => {
    for (const clause of TERMS) expect(render("invoice")).toContain(clause);
  });
});

describe("the quotation's terms and acceptance page", () => {
  it("prints the clauses, under their own heading", () => {
    const text = render("quotation");
    expect(text).toContain("TERMS & CONDITIONS");
    for (const clause of TERMS) expect(text).toContain(clause);
  });

  it("names what is being accepted, on the page that is signed", () => {
    /* A signed page gets detached, scanned and sent back on its own, so it
       has to mean something without the rest of the quotation. */
    const text = render("quotation");
    expect(text).toContain("ACCEPTANCE OF QUOTATION");
    expect(text).toContain("TZ/PI/2026-27/0007");
    expect(text).toContain("ABC Private Limited");
    expect(text).toContain("Authorised Signatory");
  });

  it("gives the amount in figures and in words", () => {
    /* A signature against a figure alone is the easiest thing in the world
       to dispute. */
    const text = render("quotation");
    expect(text).toMatch(/Rupees Only|rupees only/i);
  });

  it("takes a sheet of its own on the typeset design, and may share one on the banded", () => {
    /* THIS USED TO ASSERT "one page more", FULL STOP — and it passed for a
       reason that was not the rule. drawTermsPage has always said a sheet
       of its own ONLY WHEN THIS ONE IS SPENT, below 120mm left, because
       opening a third sheet behind a page that is nine tenths white is
       worse than sharing. What held the banded case over that line was the
       partner bands sitting above the terms; once those moved to the foot
       of the last page, a short quotation had the room and shared, and the
       test failed on behaviour the renderer had always promised.

       So it asserts the rule now, rather than the coincidence. */
    const pages = (m: ReturnType<typeof modelFor>) =>
      renderDocumentPdf({ model: m.model, rows: m.rows }).getNumberOfPages();
    const pagesWithout = (m: ReturnType<typeof modelFor>) =>
      renderDocumentPdf({ model: { ...m.model, termsPage: null }, rows: m.rows }).getNumberOfPages();

    /* The typeset design keeps its clean break, always. */
    const plain = modelFor("quotation");
    plain.model.header.companyName = "Northwind Trading LLP";
    expect(pages(plain)).toBe(pagesWithout(plain) + 1);

    /* The banded one may share, never costs more than one extra sheet, and
       never loses the clauses. */
    const banded = modelFor("quotation");
    expect(pages(banded)).toBeGreaterThanOrEqual(pagesWithout(banded));
    expect(pages(banded)).toBeLessThanOrEqual(pagesWithout(banded) + 1);
    for (const clause of TERMS) expect(render("quotation")).toContain(clause);
  });

  it("does not print the terms twice", () => {
    /* They moved off the money column to get here. Leaving them in both
       places is the obvious way to get this wrong. */
    const text = render("quotation");
    const clause = TERMS[1]!;
    expect(text.split(clause).length - 1).toBe(1);
  });

  it("does not print the bank details twice either", () => {
    /* The column the terms left is where the bank details go now, and
       drawBankDetails draws them below. Only one of the two may — on
       every kind of document, not just the one that moved. The preview
       got this wrong for quotations while the PDF had it right, which is
       why the decision now lives on the model as money.bankBelow. */
    for (const kind of ["quotation", "proforma", "invoice"] as const) {
      expect(render(kind).split("50200045678901").length - 1, kind).toBe(1);
    }
  });

  it("asks for a countersignature on a quotation and nothing else", () => {
    /* A proforma and an invoice demand payment rather than offer terms to
       be countersigned. A purchase order does take the annexure — its
       twenty-five clauses will not share a page with the order — but not
       the acceptance panel: the supplier signs the acknowledgement box on
       the order itself, and asking twice is asking for the wrong one back. */
    for (const kind of ["proforma", "invoice"] as const) {
      expect(render(kind), kind).not.toContain("ACCEPTANCE OF QUOTATION");
      expect(modelFor(kind).model.termsPage, kind).toBe(null);
    }
    expect(render("purchase_order")).not.toContain("ACCEPTANCE OF QUOTATION");
    expect(modelFor("purchase_order").model.termsPage?.acceptance).toBe(null);
  });
});

describe("terms written with run-in headings", () => {
  /* The supplied domestic set is written "Heading: sentence." The heading
     is set in bold, which splitTextToSize cannot wrap — it measures in one
     font — so the wrap is hand-rolled. These check what that produces. */
  const LABELLED = [
    "Delivery Timeline: Delivery and execution timelines are indicative and subject to product "
    + "availability, vendor approvals, licensing activation and other dependencies beyond our "
    + "reasonable control.",
    "Order Confirmation: Orders shall be considered confirmed only upon receipt of an official "
    + "Purchase Order (PO) and/or advance payment, as applicable.",
    "Important Note: For Government and GeM transactions, the applicable GeM bid conditions, "
    + "contract terms, SLA and statutory requirements shall prevail over these standard quotation "
    + "terms wherever there is any inconsistency.",
  ];

  const labelled = (docType: "quotation" | "proforma" = "quotation") => {
    const d = { ...doc, terms: LABELLED };
    const totals = computeDocument(d, "Delhi");
    const model = buildDocumentModel({
      doc: d, settings, totals, docType, template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", accountName: "TechZoid", account: "50200045678901", ifsc: "HDFC0000123" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    return { model, runs: pdfRuns(new Uint8Array(renderDocumentPdf({ model, rows: totals.rows }).output("arraybuffer"))) };
  };

  it("loses no word and repeats none, wrapping around the bold heading", () => {
    /* THE TEST THAT MATTERS for a hand-rolled wrap. Joining the runs in
       order has to give back each clause exactly: a word dropped at a line
       break, or one drawn twice, shows up here and nowhere else. */
    const joined = labelled().runs.join(" ").replace(/\s+/g, " ");
    for (const clause of LABELLED) expect(joined).toContain(clause);
  });

  it("draws the heading as its own run, so it can be bold", () => {
    const { runs } = labelled();
    expect(runs).toContain("Delivery Timeline:");
    expect(runs).toContain("Order Confirmation:");
  });

  it("numbers the terms but not the note", () => {
    /* The note says the GeM conditions prevail OVER these terms. Numbered
       among them it would be one of the things it overrides. */
    const { model, runs } = labelled();
    expect(model.termsPage!.clauses).toHaveLength(2);
    /* The GeM note, and the Microsoft price revision the fixture's
       Microsoft line brings with it — both notes, neither numbered. */
    expect(model.termsPage!.notes.join(" ")).toContain("GeM bid conditions");
    expect(model.termsPage!.notes.join(" ")).toContain("MICROSOFT PRICE REVISION");
    expect(runs).toContain("1.");
    expect(runs).toContain("2.");
    expect(runs).not.toContain("3.");
  });

  it("keeps the note out of the numbering on a proforma too", () => {
    /* A proforma prints its terms under the money block rather than on a
       page of its own. Numbering the note there and not on the quotation
       would have the same document say both things. */
    const { model, runs } = labelled("proforma");
    expect(model.termsPage).toBe(null);
    const blocks = model.notes.filter((b) => b.lines.length);
    const geM = blocks.find((b) => b.lines.join(" ").includes("GeM bid conditions"))!;
    expect(geM.numbered).toBe(false);
    /* The terms block itself carries the two clauses and nothing else;
       the note is its own block below it. (A proforma also prints a
       payment-instructions block, which is numbered and is why counting
       "3." across the whole page would prove nothing here.) */
    const termsBlock = blocks.find((b) => b.heading === "TERMS & CONDITIONS")!;
    expect(termsBlock.lines).toHaveLength(2);
    expect(termsBlock.numbered).not.toBe(false);
    expect(runs).toContain("Important Note:");
  });

  it("says whose terms they are, under the heading", () => {
    /* A signing page arrives detached. The number identifies the
       quotation; the name identifies the company without decoding it. */
    expect(labelled().runs).toContain("TECHZOID TECHNOLOGIES PRIVATE LIMITED");
  });
});

describe("the scan code on the page", () => {
  /**
   * REBUILT FROM THE FILE, not from the model.
   *
   * The renderer draws each horizontal run of dark modules as one
   * rectangle, because 625 separate ones leave hairline seams a phone
   * reads as damage. That merging is where this can go wrong — an
   * off-by-one in a run, a transposed row — and none of it shows in a
   * model assertion or to the eye: a corrupted QR still looks like a QR.
   *
   * So the modules are read back out of the PDF's own rectangle
   * operators and compared to the matrix the document asked for. The
   * geometry is self-locating: the module rows are the only rectangles on
   * the page with that height.
   */
  /** The square's printed size in mm, in its usual place in the header. */
  const SCAN_MM = 24;

  /** The module rectangles themselves, for a test about where they are. */
  const moduleRects = (bytes: Uint8Array, size: number, mm = SCAN_MM) => {
    const stream = pdfStreams(bytes);
    const out: Array<{ x: number; y: number; w: number; h: number }> = [];
    const re = /([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) re\s+f/g;
    const cellPt = (mm / size) * (72 / 25.4);
    for (let m = re.exec(stream); m; m = re.exec(stream)) {
      const r = { x: +m[1]!, y: +m[2]!, w: +m[3]!, h: +m[4]! };
      if (Math.abs(Math.abs(r.h) - cellPt) < cellPt * 0.2) out.push(r);
    }
    expect(out.length, "no module rows found in the PDF").toBeGreaterThan(0);
    return out;
  };

  const modulesFromPdf = (bytes: Uint8Array, size: number, mm = SCAN_MM): boolean[][] => {
    const stream = pdfStreams(bytes);
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const re = /([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) re\s+f/g;
    for (let m = re.exec(stream); m; m = re.exec(stream)) {
      rects.push({ x: +m[1]!, y: +m[2]!, w: +m[3]!, h: +m[4]! });
    }
    /* One cell is mm/size; everything else drawn on the page is taller
       than two of them. A purchase order's square is the 15mm one at the
       head of the page, not the 24mm one every other document carries. */
    const cellPt = (mm / size) * (72 / 25.4);
    const cells = rects.filter((r) => Math.abs(Math.abs(r.h) - cellPt) < cellPt * 0.2);
    expect(cells.length, "no module rows found in the PDF").toBeGreaterThan(0);

    const x0 = Math.min(...cells.map((r) => r.x));
    const x1 = Math.max(...cells.map((r) => r.x + r.w));
    const yTop = Math.max(...cells.map((r) => r.y));
    const cell = (x1 - x0) / size;

    const grid = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
    for (const r of cells) {
      const row = Math.round((yTop - r.y) / cell);
      const col = Math.round((r.x - x0) / cell);
      const run = Math.max(1, Math.round(r.w / cell));
      for (let i = 0; i < run; i++) {
        if (grid[row] && col + i < size) grid[row]![col + i] = true;
      }
    }
    return grid;
  };

  it("carries the document's number, module for module", () => {
    const { model, rows } = modelFor("quotation");
    const bytes = new Uint8Array(renderDocumentPdf({ model, rows }).output("arraybuffer"));
    const want = scanMatrix(model.scan!.payload);
    expect(modulesFromPdf(bytes, want.length)).toEqual(want);
  });

  it("is in the signature row on the banded design, and the top right without it", () => {
    /* WHERE IT IS DEPENDS ON WHICH HEAD THE DOCUMENT HAS, and both are
       pinned because a layout change could drop the square altogether —
       or put it back at the foot of the page — without anything else
       noticing. It very nearly did: the supplied artwork gives the top
       right of the masthead to a photograph, and the first cut of that
       header simply stopped drawing the square.
       On the banded head it moves down to the signature row, which is
       the one band on that page with room to spare. On the typeset head
       every other company still gets, it stays beside the number.
       PDF coordinates run up from the bottom-left: a large y is the top
       of the sheet. */
    const A4_W = 595.28, A4_H = 841.89;

    const banded = modelFor("quotation");
    const bandedCells = moduleRects(
      new Uint8Array(renderDocumentPdf(banded).output("arraybuffer")),
      scanMatrix(banded.model.scan!.payload).length,
    );
    /* ACROSS the sheet, not down it. The square sits at the LEFT of the
       signature row, and which page that row lands on depends on how long
       the quotation is — the partner bands can take the foot of page one
       and start the row at the top of page two. Pinning it to the lower
       half of a page was a proxy for "not beside the masthead", and the
       proxy broke the first time the row moved. Where it is across the
       page is what tells the two heads apart, and it does not move. */
    expect(Math.min(...bandedCells.map((r) => r.x))).toBeLessThan(A4_W * 0.4);

    const plain = modelFor("quotation");
    plain.model.header.companyName = "Northwind Trading LLP";
    const plainCells = moduleRects(
      new Uint8Array(renderDocumentPdf(plain).output("arraybuffer")),
      scanMatrix(plain.model.scan!.payload).length,
    );
    expect(Math.max(...plainCells.map((r) => r.y))).toBeGreaterThan(A4_H * 0.85);
    expect(Math.min(...plainCells.map((r) => r.x))).toBeGreaterThan(A4_W * 0.4);
  });

  it("is at the head of a purchase order, top right beside the reference card", () => {
    /* ASKED FOR IN THOSE WORDS: "the barcode is showing in middle.. it
       must come top right". It was in the signature row half way down the
       sheet — where it went when the masthead was given over to artwork
       and the top right was thought to be spoken for. It is not: the
       reference card gives up 5mm a cell and the square sits beside it.
       PDF coordinates run up from the bottom-left, so a large y is the
       top of the sheet. */
    const A4_W = 595.28, A4_H = 841.89;
    const po = modelFor("purchase_order");
    const cells = moduleRects(
      new Uint8Array(renderDocumentPdf(po).output("arraybuffer")),
      scanMatrix(po.model.scan!.payload).length,
      15,
    );
    expect(Math.min(...cells.map((r) => r.x))).toBeGreaterThan(A4_W * 0.75);
    expect(Math.max(...cells.map((r) => r.y))).toBeGreaterThan(A4_H * 0.82);
    /* ONCE, not twice. Drawing it at the head without standing the old one
       down would put the same payload on the page in two places, and the
       one in the middle is the one that was complained about. */
    const span = Math.max(...cells.map((r) => r.x + r.w)) - Math.min(...cells.map((r) => r.x));
    expect(span).toBeLessThan((16 / 25.4) * 72);
  });

  it("prints the number too, for anyone without a camera", () => {
    /* No caption under the square in the header: the number plaque is
       two centimetres away, and the words would not fit the height the
       header already has. */
    expect(render("quotation")).toContain("TZ/PI/2026-27/0007");
  });

  it("is on every kind of document", () => {
    /* A delivery challan gets lost as readily as a quotation. */
    for (const kind of ["quotation", "proforma", "invoice", "purchase_order"] as const) {
      const { model, rows } = modelFor(kind);
      expect(model.scan, kind).not.toBeNull();
      const bytes = new Uint8Array(renderDocumentPdf({ model, rows }).output("arraybuffer"));
      const want = scanMatrix(model.scan!.payload);
      expect(modulesFromPdf(bytes, want.length, kind === "purchase_order" ? 15 : SCAN_MM), kind)
        .toEqual(want);
    }
  });

  it("costs the document no extra page", () => {
    /* It is drawn inside the signature band. Given its own flow it took a
       page of its own on a full quotation — a page somebody has to print
       to get a square that was already on page one. */
    const { model, rows } = modelFor("quotation");
    const withCode = renderDocumentPdf({ model, rows }).getNumberOfPages();
    const without = renderDocumentPdf({ model: { ...model, scan: null }, rows }).getNumberOfPages();
    expect(withCode).toBe(without);
  });

  it("is left off when the section is switched off", () => {
    /* Counted, not looked for by its caption: there is no caption under
       the square in the header, so asking for one would pass whether the
       code was there or not. */
    const { model, rows } = modelFor("quotation");
    const off = new Uint8Array(renderDocumentPdf({ model: { ...model, scan: null }, rows }).output("arraybuffer"));
    const size = scanMatrix(model.scan!.payload).length;
    const cellPt = (SCAN_MM / size) * (72 / 25.4);
    const stream = pdfStreams(off);
    const re = /([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) re\s+f/g;
    let cells = 0;
    for (let m = re.exec(stream); m; m = re.exec(stream)) {
      if (Math.abs(Math.abs(+m[4]!) - cellPt) < cellPt * 0.2) cells += 1;
    }
    expect(cells).toBe(0);
  });
});

describe("the header beside the scan code", () => {
  /**
   * THE BUG THIS EXISTS FOR, and why it is geometry and not text.
   *
   * With a logo uploaded, the logo pushes the company name down into the
   * square's band. The name was drawn at full width and the square's
   * white field was painted over it afterwards, so TechZoid's own
   * quotations went out reading "TECHZOID TECHNOLOGIES PRIVATE LIM".
   *
   * Every character was in the file. pdfText finds the whole name, and
   * every text assertion in this suite passed throughout. Only where the
   * ink lands says anything, so this measures it.
   *
   * A 4x1 pixel PNG stands in for the logo: fitBox sizes the box from
   * the w/h on the model, not from the image, so the picture only has to
   * be a picture.
   */
  const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAIAAAB2XpiaAAAADUlEQVR4nGMQ0YiCIwAOMQJZ3alrTwAAAABJRU5ErkJggg==";
  const MM = 72 / 25.4;
  const A4_H = 841.89;
  /* The renderer's own constants: 13mm margin, the square 10mm below the
     header's top, 24mm plus two 2mm quiet margins, 4mm clear of the
     74mm meta column. */
  const M = 13, SCAN_TOP = 10, SCAN_BOX = 28, RIGHT_W = 74, CW = 210 - M * 2;
  const SCAN_X = M + CW - RIGHT_W - 4 - SCAN_BOX;

  /**
   * Which face each /Fn resource is, read out of the file itself.
   * The resources dictionary maps "/F2 10 0 R" and object 10 carries
   * "/BaseFont /Helvetica-Bold". Without this the runs can only be
   * measured in a guessed weight, and bold is about 4% wider than
   * regular — enough to report an overlap that is not there.
   */
  const fontMap = (bytes: Uint8Array): Record<string, "normal" | "bold" | "italic" | "bolditalic"> => {
    const raw = Buffer.from(bytes).toString("latin1");
    const byObject: Record<string, string> = {};
    const objRe = /(\d+) 0 obj\s*<<[^>]*?\/BaseFont \/([A-Za-z-]+)/g;
    for (let m = objRe.exec(raw); m; m = objRe.exec(raw)) byObject[m[1]!] = m[2]!;
    const out: Record<string, "normal" | "bold" | "italic" | "bolditalic"> = {};
    const resRe = /\/(F\d+) (\d+) 0 R/g;
    for (let m = resRe.exec(raw); m; m = resRe.exec(raw)) {
      const base = byObject[m[2]!] ?? "Helvetica";
      const bold = /Bold/.test(base);
      const italic = /Oblique|Italic/.test(base);
      out[m[1]!] = bold && italic ? "bolditalic" : bold ? "bold" : italic ? "italic" : "normal";
    }
    return out;
  };

  /** Every drawn run with its position, size and face. */
  const runs = (bytes: Uint8Array) => {
    const stream = pdfStreams(bytes);
    const faces = fontMap(bytes);
    const out: Array<{ x: number; y: number; size: number; style: string; text: string }> = [];
    let size = 0, x = 0, y = 0, style = "normal";
    const re = /\/(F\d+) ([\d.]+) Tf|([-\d.]+) ([-\d.]+) Td|\(((?:[^()\\]|\\.)*)\)\s*Tj/g;
    for (let m = re.exec(stream); m; m = re.exec(stream)) {
      if (m[1]) { style = faces[m[1]] ?? "normal"; size = +m[2]!; }
      else if (m[3] !== undefined) { x = +m[3]!; y = +m[4]!; }
      else out.push({ x, y, size, style, text: m[5]! });
    }
    return out;
  };

  const withLogo = () => {
    const { model, rows } = modelFor("quotation");
    const m = {
      ...model,
      header: { ...model.header, logo: { src: LOGO, w: 420, h: 110 } },
    };
    return new Uint8Array(renderDocumentPdf({ model: m, rows }).output("arraybuffer"));
  };

  it("keeps every line clear of the square, logo or no logo", () => {
    for (const [what, bytes] of [
      ["no logo", new Uint8Array(renderDocumentPdf(modelFor("quotation")).output("arraybuffer"))],
      ["with a logo", withLogo()],
    ] as const) {
      /* The square's band, in PDF coordinates, which run up from the
         bottom-left. */
      const bandTop = A4_H - (M + SCAN_TOP) * MM;
      const bandBottom = A4_H - (M + SCAN_TOP + SCAN_BOX) * MM;
      const beside = runs(bytes).filter((r) =>
        Math.abs(r.x - M * MM) < 1 && r.y < bandTop && r.y > bandBottom);
      expect(beside.length, `${what}: nothing drawn beside the square at all`).toBeGreaterThan(0);

      const ruler = new jsPDF({ unit: "mm", format: "a4" });
      for (const r of beside) {
        ruler.setFont("helvetica", r.style).setFontSize(r.size);
        const right = M + ruler.getTextWidth(r.text);
        expect(right, `${what}: "${r.text}" reaches ${right.toFixed(1)}mm, square starts at ${SCAN_X}mm`)
          .toBeLessThanOrEqual(SCAN_X);
      }
    }
  });

  it("still prints the whole company name when a logo pushes it down", () => {
    /* Wrapped onto two lines rather than cut off — joining the runs back
       up has to give the name entire. */
    const joined = runs(withLogo()).map((r) => r.text).join(" ").replace(/\s+/g, " ");
    expect(joined).toContain("TECHZOID TECHNOLOGIES PRIVATE LIMITED");
  });
});

describe("the signature, once and only once", () => {
  /**
   * THE DUPLICATE THIS PINS.
   *
   * drawSignature() draws the signature block unconditionally — only the
   * acceptance box beside it is optional. The banded design draws the
   * signature and the seal beside the bank card instead, and then called
   * drawSignature() for the acceptance box, which quietly drew a SECOND
   * "For {company}", a second seal and a second signatory line directly
   * underneath the first. Two identical signature blocks on one page, on
   * the document a customer reads.
   *
   * The comment at that call site said "only the acceptance annexure is
   * left for drawSignature here", which was simply untrue, and a comment
   * is not a test.
   */
  const withAcceptance = (name: string) => {
    const totals = computeDocument(doc, "Delhi");
    const model = buildDocumentModel({
      doc,
      settings: { ...settings, company: { ...(settings as never as { company: object }).company, name } },
      totals,
      docType: "quotation",
      template: {
        ...DEFAULT_DOC_TEMPLATE,
        sections: { ...DEFAULT_DOC_TEMPLATE.sections, customerAcceptance: true },
      },
      bankAccount: { name: "HDFC Bank Ltd", accountName: "TechZoid", account: "50200045678901", ifsc: "HDFC0000123" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    expect(model.signature.acceptance, "the fixture must actually have an acceptance box").not.toBeNull();
    const text = pdfText(new Uint8Array(renderDocumentPdf({ model, rows: totals.rows }).output("arraybuffer")));
    const first = name.split(" ")[0]!;
    return (text.match(new RegExp("For " + first, "g")) ?? []).length;
  };

  it("PRINTS ONE SIGNATURE BLOCK ON THE BANDED DESIGN, not two", () => {
    /* The acceptance annexure on the terms page carries its own "For and
       on behalf of" wording, not this one, so the count is page one's. */
    expect(withAcceptance("TechZoid Technologies Private Limited")).toBe(1);
  });

  it("still prints exactly one on the typeset design every other company gets", () => {
    /* There drawSignature draws both, and must go on doing so: without
       it a document leaves the building never having had a signature
       block printed at all. */
    expect(withAcceptance("Northwind Trading LLP")).toBe(1);
  });
});

/**
 * THE PERSON THE CUSTOMER DEALS WITH, AND HOW TO REACH THEM.
 *
 * Asked for as "I also want agent name and contact details to mention on
 * the quotation". The name was already there, buried in the quiet rule of
 * references under the party cards — a label and a name, with no way to
 * use it. The number and the address are the point.
 *
 * Read off the rendered page rather than the model, for the reason at the
 * top of this file: a model that builds a contact block no renderer draws
 * is exactly the proforma-terms bug again.
 */
const agentDoc = {
  ...doc,
  preparedBy: "Abhinav Jain",
  preparedByDesignation: "Sales Manager",
  preparedByPhone: "+91 98100 12345",
  preparedByEmail: "abhinav@techzoidtechnologies.com",
};

const renderWith = (
  over: Record<string, unknown>,
  docType: "quotation" | "proforma" | "invoice" | "purchase_order" = "quotation",
  over2: Record<string, unknown> = {},
) => {
  const d = { ...agentDoc, ...over };
  const totals = computeDocument(d, "Delhi");
  const model = buildDocumentModel({
    doc: d,
    settings: { company: { ...settings.company, ...over2 } },
    totals, docType, template: DEFAULT_DOC_TEMPLATE,
    bankAccount: { name: "HDFC Bank Ltd", accountName: "TechZoid", account: "50200045678901", ifsc: "HDFC0000123" },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  return pdfText(new Uint8Array(renderDocumentPdf({ model, rows: totals.rows }).output("arraybuffer")));
};

describe("the agent's name and contact details", () => {
  it("prints the name, the title, the number and the address", () => {
    const text = renderWith({});
    expect(text).toContain("Your contact for this quotation");
    expect(text).toContain("Abhinav Jain, Sales Manager");
    expect(text).toContain("+91 98100 12345");
    expect(text).toContain("abhinav@techzoidtechnologies.com");
  });

  it("says it once, not twice", () => {
    /* The references rule under the party cards already carried "Sales
       Executive: <name>". Leaving both in printed the same person twice,
       three lines apart, one of them useless. */
    const text = renderWith({});
    expect(text).not.toContain("Sales Executive");
    expect(text.split("Abhinav Jain").length - 1).toBe(1);
  });

  it("falls back to the company's own line when the agent has no mobile", () => {
    /* Not a fudge: with no mobile of their own recorded, the company's
       number IS how a customer reaches them. A contact block with a name
       and no way to use it would be worse. */
    const text = renderWith(
      { preparedByPhone: "", preparedByEmail: "" },
      "quotation",
      { phone: "+91 11 4034 4141", email: "sales@techzoidtechnologies.com" },
    );
    expect(text).toContain("Abhinav Jain, Sales Manager");
    expect(text).toContain("+91 11 4034 4141");
    expect(text).toContain("sales@techzoidtechnologies.com");
  });

  it("names the document it is about", () => {
    expect(renderWith({}, "proforma")).toContain("Your contact for this proforma invoice");
    expect(renderWith({}, "invoice")).toContain("Your contact for this invoice");
  });

  it("stays off a purchase order", () => {
    /* That one goes to a SUPPLIER. The person named on it is buying, and
       the supplier already holds their own contact in the vendor record. */
    const text = renderWith({}, "purchase_order");
    expect(text).not.toContain("Your contact for this");
    expect(text).not.toContain("abhinav@techzoidtechnologies.com");
  });

  it("reaches a tenant who does not use the supplied letterhead", () => {
    /* The four baked bands are TechZoid's own artwork, so every other
       company gets the typeset header instead — and used to get no contact
       block at all, because it was wired into one of the two layouts. */
    const text = renderWith({}, "quotation", { name: "Northline Logistics Pvt Ltd" });
    expect(text).toContain("Your contact for this quotation");
    expect(text).toContain("+91 98100 12345");
  });

  it("prints nothing at all when the document names nobody", () => {
    const text = renderWith({ preparedBy: "", preparedByPhone: "", preparedByEmail: "" });
    expect(text).not.toContain("Your contact for this");
  });

  /**
   * WHERE a run sits, not just that its text exists.
   *
   * Text written off the right edge of the sheet is still in the content
   * stream, so every assertion built on extracted text passes while the
   * page is wrong. That is not a hypothetical: the first cut of this block
   * ran a long address off the page, and a text-only test of it passed.
   * Mutating the layout back proved the test blind before this was added.
   */
  const placed = (bytes: Uint8Array): Array<{ x: number; size: number; text: string }> => {
    const stream = pdfStreams(bytes);
    const out: Array<{ x: number; size: number; text: string }> = [];
    const re = /\/F\d+ ([\d.]+) Tf[\s\S]*?([\d.]+) ([\d.]+) Td\s*\(((?:[^()\\]|\\.)*)\) Tj/g;
    for (let m = re.exec(stream); m; m = re.exec(stream)) {
      out.push({ size: Number(m[1]), x: Number(m[2]), text: unescapePdf(m[4]!) });
    }
    return out;
  };

  /** The right edge of the content column, in points. M + CW = 197mm. */
  const RIGHT_PT = 197 * (72 / 25.4);

  it("keeps every line of it inside the right margin", () => {
    const d = {
      ...agentDoc,
      preparedBy: "Priyanshi Sharma-Venkataraman",
      preparedByDesignation: "Senior Manager - Enterprise Software Licensing",
      preparedByEmail: "priyanshi.sharma-venkataraman@techzoidtechnologies.com",
    };
    const totals = computeDocument(d, "Delhi");
    const model = buildDocumentModel({
      doc: d, settings, totals, docType: "quotation", template: DEFAULT_DOC_TEMPLATE, bankAccount: {},
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const bytes = new Uint8Array(renderDocumentPdf({ model, rows: totals.rows }).output("arraybuffer"));

    /* Bold is the wider face, so measuring everything as bold can only
       over-estimate: a run that fits under this fits on the page. */
    const ruler = new jsPDF();
    const widthPt = (text: string, size: number) => {
      ruler.setFont("helvetica", "bold").setFontSize(size);
      return ruler.getTextWidth(text) * (72 / 25.4);
    };

    const mine = placed(bytes).filter((r) =>
      r.text.includes("Priyanshi") || r.text.includes("techzoidtechnologies.com") || r.text.includes("98100"));
    expect(mine.length).toBeGreaterThan(0);
    for (const run of mine) {
      expect(
        run.x + widthPt(run.text, run.size),
        `"${run.text.slice(0, 40)}…" runs past the margin`,
      ).toBeLessThanOrEqual(RIGHT_PT + 1);
    }
  });

  it("keeps a long name, title and address inside the page", () => {
    /* THE FAULT THIS IS FOR, caught by rendering it and looking. The first
       cut measured the name and wrapped the contact details into whatever
       width was left; with a long enough name and job title that was a few
       millimetres, and jsPDF will happily set text in a width that small —
       off the right edge of the sheet, broken mid-word. */
    const text = renderWith({
      preparedBy: "Priyanshi Sharma-Venkataraman",
      preparedByDesignation: "Senior Manager - Enterprise Software Licensing",
      preparedByEmail: "priyanshi.sharma-venkataraman@techzoidtechnologies.com",
    });
    /* Whole and unbroken, which it was not when it ran off the edge. */
    expect(text).toContain("priyanshi.sharma-venkataraman@techzoidtechnologies.com");
    expect(text).toContain("Priyanshi Sharma-Venkataraman, Senior Manager - Enterprise Software Licensing");
  });
});

/**
 * THE PARTNER MARKS AND THE GeM BANNER, ON THE FIRST PAGE AND THE LAST.
 *
 * Asked for in those words. They used to be drawn once, in the middle of
 * the document, directly above the terms — so a buyer reading only the
 * covering sheet never saw them, and a buyer reading to the end found them
 * wedged between the quotation and its own conditions.
 *
 * Checked by WHICH PAGE each image is drawn on, not by whether the render
 * succeeded. The bands are artwork: no text comes out of them, so every
 * assertion this file makes about text is blind to them.
 */
describe("the partner bands", () => {
  /** A model with however many identical lines. */
  const quoteOf = (lines: number) => {
    const items = Array.from({ length: lines }, (_, i) => ({
      id: String(i), desc: `Line item number ${i + 1}`, qty: 2, unit: "Nos.", rate: 48000, gst: 18,
    }));
    const d = { ...doc, items };
    const totals = computeDocument(d, "Delhi");
    const model = buildDocumentModel({
      doc: d, settings, totals, docType: "quotation", template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", accountName: "TechZoid", account: "50200045678901", ifsc: "HDFC0000123" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    return new Uint8Array(renderDocumentPdf({ model, rows: totals.rows }).output("arraybuffer"));
  };
  const longDoc = () => quoteOf(12);

  /** How tall a band comes out, in points, drawn across the full sheet.
   *  Measured rather than guessed: the single row and the GeM banner are
   *  within about a point of each other, and a looser match would not
   *  tell them apart. */
  const heightPt = (band: { w: number; h: number }) => (band.h / band.w) * 210 * (72 / 25.4);

  /** Which pages a given band is drawn on. */
  const pagesWith = (bytes: Uint8Array, band: { w: number; h: number }): number[] =>
    pageStreams(bytes).flatMap((page, i) => {
      const hit = [...page.matchAll(/([\d.]+) 0 0 ([\d.]+) [\d.]+ [\d.]+ cm\s*\/[A-Za-z0-9]+ Do/g)]
        .some((m) => Number(m[1]) > 500 && Math.abs(Number(m[2]) - heightPt(band)) < 0.5);
      return hit ? [i + 1] : [];
    });

  const bandPages = (bytes: Uint8Array) => pagesWith(bytes, DOC_PARTNERS);
  const rowPages = (bytes: Uint8Array) => pagesWith(bytes, DOC_PARTNERS_ROW);

  /** Which page the grand total landed on. */
  const totalPage = (bytes: Uint8Array): number =>
    pageStreams(bytes).findIndex((p) => p.includes("GRAND TOTAL")) + 1;

  it("always closes the document with them", () => {
    for (const lines of [1, 5, 12]) {
      const pages = pageStreams(quoteOf(lines)).length;
      expect(bandPages(quoteOf(lines)), `${lines} lines`).toContain(pages);
    }
  });

  it("puts a single row of marks on the first page, under the total", () => {
    /* REPORTED, in two steps. First the whole card went above the items
       table and pushed the grand total onto page two — "grand total should
       stay on first page". Then: "make it single row of logos so it fits
       first page".

       And it does. The full card is 38mm and the GeM banner another 13mm,
       against about 19mm left under the total on a normal quotation; one
       row is 13mm and goes in under it. */
    for (const lines of [1, 2, 4, 6]) {
      const bytes = quoteOf(lines);
      expect(totalPage(bytes), `${lines} lines`).toBe(1);
      expect(rowPages(bytes), `${lines} lines`).toContain(1);
      /* The full wall is NOT what goes on page one — that was the version
         that cost the total its place. */
      expect(bandPages(bytes), `${lines} lines`).not.toContain(1);
    }
  });

  it("never pushes the grand total off the first page to make room", () => {
    /* The invariant, over a range rather than a line count I picked: if a
       band reached page one, the total is there too. */
    for (const lines of [1, 2, 4, 6, 8, 10, 14]) {
      const bytes = quoteOf(lines);
      if (rowPages(bytes).includes(1) || bandPages(bytes).includes(1)) {
        expect(totalPage(bytes), `${lines} lines: artwork took page one from the total`).toBe(1);
      }
    }
  });

  it("puts the last one at the foot, not adrift in the middle of the sheet", () => {
    /* jsPDF writes a transform before each image: "w 0 0 h x y cm". The
       last page's bands must sit low on it — "last of the page" was the
       phrase, and a partner wall halfway down a mostly empty final sheet
       is what it used to look like. */
    const pages = pageStreams(longDoc());
    const lastPage = pages[pages.length - 1]!;
    const A4_H = 841.89;
    const placements = [...lastPage.matchAll(/([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm\s*\/([A-Za-z0-9]+) Do/g)]
      .map((m) => ({ w: Number(m[1]), h: Number(m[2]), y: Number(m[4]) }));
    /* The full-width ones are the bands and the footer artwork. */
    const wide = placements.filter((p) => p.w > A4_H * 0.6);
    expect(wide.length).toBeGreaterThanOrEqual(3);
    /* All of them in the bottom half of the sheet. */
    for (const p of wide) expect(p.y).toBeLessThan(A4_H * 0.5);
  });
});

/**
 * THE UPI SQUARE ON A PROFORMA.
 *
 * Asked for: "use this QR Code on all Proforma Invoice for payment."
 *
 * The field existed — BankAccount.upiQr, carried onto the model — and
 * NOTHING FILLED IT AND NOTHING DREW IT. Exactly the fault at the top of
 * this file: a model that builds something no renderer reads.
 *
 * The square is always the image the company uploaded. This renderer must
 * never compose one: a QR encodes a payee address, and one it drew itself,
 * off by a character, is money arriving somewhere else with nothing on the
 * page looking wrong.
 */
describe("the UPI payment square", () => {
  /* A real little PNG, not a 1x1 pixel: jsPDF reads the IHDR to place
     an image and refuses one it cannot measure. */
  const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAH4AAAB+CAIAAABtQTLfAAAB4klEQVR42u3dQW7DMAxE0ajo/a/s7puNQHBEIXl/WQS28kGwA4mO12uU53n+/WWt9QH32uHnBeqpB/XUI8TaSQJtN9tIFDt3f79OV3o5+d1VvYZDPainHjF+u5JJLi3M7rTkvruq13CoB/XUYzbhzJLbV1H1Gg6opx7USzj3pJeufRVzOBoOqKce1H9zwrl/FyW3wtyVVb2GQz2opx4x1v1LrM0eq3pQTz2op/6LKZ5S1U58urLKzrNUxcB3cKZa1Ws41IN66jGbcHb+g8+eZHXt4ZzcL1L1Gg71oJ56zCac235bZmcHaXZXZ2c9ql7DoR7UU49cwpk9b+q6ctczWV25yO/haDignnpQP5twcqmji67JnNueMVf1Gg71oJ56zCac2WzQdSZVW08uual6DYd6UE89Tiac3JRLV8Y4OdWc279S9RoO9aCeeuQSTtckbS4/1KjlopOTOapew6Ee1FOPGNe9W7y2ntzscW2FO9dR9RoO9aCeeswmnJPzM7Unubqe/6plp9pnVL2GQz2opx4xht+8OXtG1nWSVfuMqtdwqAf11ONTE84OJ3/fb+fuXYlL1Ws41IN66hFjeA7n/rdq5s62VL2GQz2opx4nE85sfrjtLeG5vKfqNRzqQT31iPEHAbbQCazXB1oAAAAASUVORK5CYII=";

  const proformaWith = (upiQr: string) => {
    const totals = computeDocument(doc, "Delhi");
    const model = buildDocumentModel({
      doc, settings, totals, docType: "proforma", template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", accountName: "TechZoid Technologies Private Limited Collections", account: "50200045678901", ifsc: "HDFC0000123", upiQr },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    return { model, bytes: new Uint8Array(renderDocumentPdf({ model, rows: totals.rows }).output("arraybuffer")) };
  };

  it("carries the account's own QR onto the model", () => {
    expect(proformaWith(PIXEL).model.money.bank!.upiQr).toBe(PIXEL);
  });

  it("prints it, with a caption saying what it is for", () => {
    /* The half that was missing. */
    expect(pdfText(proformaWith(PIXEL).bytes)).toContain("SCAN TO PAY");
  });

  it("prints nothing of the sort when no QR is on the account", () => {
    const { model, bytes } = proformaWith("");
    expect(model.money.bank!.upiQr).toBeNull();
    expect(pdfText(bytes)).not.toContain("SCAN TO PAY");
  });

  it("keeps the account details clear of the square", () => {
    /* THE FAULT, and the reason this is measured rather than read. The
       square was drawn over a full-width column, so the account name —
       the one row on a payment block nobody can afford to misread — ran
       underneath it. Asserting the NAME IS PRESENT passes either way:
       text under a QR is still in the content stream. Only where it sits
       tells them apart. */
    const { bytes } = proformaWith(PIXEL);
    /* pdfStreams, not the per-page helper scoped above: the bank block
       is on page one and these matches are unique to it. */
    const page = pdfStreams(bytes);
    const mm = (pt: number) => pt / (72 / 25.4);

    /* Where the square itself was placed. */
    const square = [...page.matchAll(/([\d.]+) 0 0 ([\d.]+) ([\d.]+) [\d.]+ cm\s*\/[A-Za-z0-9]+ Do/g)]
      .map((m) => ({ w: Number(m[1]), x: Number(m[3]) }))
      .find((p) => Math.abs(mm(p.w) - 28) < 0.5);
    expect(square, "the 28mm UPI square").toBeTruthy();

    const ruler = new jsPDF();
    const runs = [...page.matchAll(/\/F\d+ ([\d.]+) Tf[\s\S]*?([\d.]+) [\d.]+ Td\s*\(((?:[^()\\]|\\.)*)\) Tj/g)]
      .map((m) => ({ size: Number(m[1]), x: Number(m[2]), text: unescapePdf(m[3]!) }));
    /* The BANK's own values, anchored. A loose /Limited/ also caught the
       customer's name in the Bill To card, which sits on the other side
       of the sheet and has nothing to do with this. */
    const nameRuns = runs.filter((r) => /^TechZoid|^50200045678901$|^HDFC0000123$|^HDFC Bank Ltd$/.test(r.text));
    expect(nameRuns.length).toBeGreaterThan(0);

    for (const r of nameRuns) {
      ruler.setFont("helvetica", "bold").setFontSize(r.size);
      const end = r.x + ruler.getTextWidth(r.text) * (72 / 25.4);
      expect(end, `"${r.text}" runs under the QR`).toBeLessThanOrEqual(square!.x + 1);
    }
  });
});

/* ────────────────── the purchase order's page budget ──────────────────
 * Asked for in these words: "the PO format you made is with too much
 * empty spaces i want all must be in one page", and then "complete
 * purchase order must be balanced in 2 pages".
 *
 * It ran to three sheets with half of page one blank. These pin the two
 * decisions that fixed it, because both are invisible in a model
 * assertion and neither leaves a mark in the text of the page.
 */
describe("a purchase order's page count", () => {
  const poDoc = {
    ...doc,
    number: "TZ/PO/2026-27/0007",
    billName: "", billGstin: "",
    vendorName: "Redington (India) Limited",
    vendorGstin: "33AAACR0977P1ZL",
    vendorAddress: "SPL Guindy House, 95 Mount Road",
    vendorState: "Tamil Nadu",
    shipSameAsBilling: false,
    shipName: "Acme Manufacturing India Pvt Ltd",
    shipAddress: "Plot 88, Sector 63",
    shipState: "Delhi",
    terms: [...PURCHASE_ORDER_TERMS],
  };

  const pagesFor = (overrides: Record<string, unknown> = {}) => {
    const d = { ...poDoc, ...overrides };
    const totals = computeDocument({ ...d, billState: d.vendorState }, "Delhi");
    const model = buildDocumentModel({
      doc: d, settings, totals, docType: "purchase_order", template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", account: "50200045678901", ifsc: "HDFC0000123" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    return renderDocumentPdf({ model, rows: totals.rows }).getNumberOfPages();
  };

  it("fits the order on one sheet and its twenty-five clauses on the next", () => {
    /* Three sheets before: the clauses in the money column are 176mm of
       6.2pt type the renderer keeps whole, so it opened a page for the
       block and took the summary, the addresses and the signatures with
       it — then spilled six clauses onto a third page with nothing else
       on it. */
    expect(pagesFor()).toBe(2);
  });

  it("still takes a second sheet for the items when there are enough of them", () => {
    /* The budget is not bought by clipping: a long order grows, it does
       not squeeze. Only the proof that two pages is what a normal order
       costs, rather than a ceiling the renderer enforces. */
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: String(i + 1), desc: `Line item number ${i + 1}`, qty: 2, unit: "Nos.", rate: 18500, gst: 18,
    }));
    expect(pagesFor({ items: many })).toBeGreaterThan(2);
  });
});

/* ────────────────── the lone supplier card ──────────────────
 * Reported, looking at a purchase order: "This is also looking empty."
 *
 * The card runs the full 184mm and held its content in a single column
 * down the left third, leaving two thirds of it white. The address takes
 * the left half now and the details the right.
 */
describe("the party card's columns", () => {
  /** Every text run on page one, with where it was drawn across the sheet. */
  const runsWithX = (bytes: Uint8Array) =>
    [...pdfStreams(bytes).matchAll(/([\d.]+) [\d.]+ Td\s*\(((?:[^()\\]|\\.)*)\) Tj/g)]
      .map((m) => ({ x: Number(m[1]), text: unescapePdf(m[2]!) }));

  const xOf = (bytes: Uint8Array, label: string): number | null =>
    runsWithX(bytes).find((r) => r.text === label)?.x ?? null;

  /* The shared fixture is a quotation and carries no supplier, so the
     purchase order is built here with one — a card with nothing in its
     right column would pass this test by having no right column. */
  const bytes = (kind: "quotation" | "purchase_order") => {
    const d = kind === "purchase_order"
      ? { ...doc, vendorName: "Redington (India) Limited", vendorGstin: "33AAACR0977P1ZL",
          vendorAddress: "SPL Guindy House, 95 Mount Road", vendorState: "Tamil Nadu",
          vendorContact: "Sales Desk", vendorPhone: "+91 44 4224 3111" }
      : doc;
    const totals = computeDocument(d, "Delhi");
    const model = buildDocumentModel({
      doc: d, settings, totals, docType: kind, template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", account: "50200045678901", ifsc: "HDFC0000123" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    return new Uint8Array(renderDocumentPdf({ model, rows: totals.rows }).output("arraybuffer"));
  };

  it("sets a purchase order's supplier details beside the address, not under it", () => {
    /* Past the middle of the sheet: that is what "a column of its own"
       means, and it is the whole fix. A4 is 595pt wide. */
    const at = xOf(bytes("purchase_order"), "GSTIN");
    expect(at, "the GSTIN label on a purchase order").not.toBeNull();
    expect(at!).toBeGreaterThan(595.28 / 2);
  });

  it("leaves a quotation's two cards in one column each", () => {
    /* 89.5mm cards split in two would give a 40mm column that wraps a
       company name onto four lines. The quotation keeps what it was
       designed with, and the Bill To details stay in the left card. */
    const at = xOf(bytes("quotation"), "GSTIN");
    expect(at, "the GSTIN label on a quotation").not.toBeNull();
    expect(at!).toBeLessThan(595.28 / 2);
  });

  it("makes the supplier card shorter than stacking it would", () => {
    /* Side by side, the card is as tall as its taller column rather than
       as tall as both — about 15mm back, which is 15mm the rest of the
       order does not have to find elsewhere. */
    const po = runsWithX(bytes("purchase_order"));
    const supplier = po.find((r) => r.text === "SUPPLIER");
    const gstin = po.find((r) => r.text === "GSTIN");
    expect(supplier && gstin).toBeTruthy();
    /* PDF y runs up the page, so a smaller drop means a shorter card. */
    const drop = [...pdfStreams(bytes("purchase_order")).matchAll(/[\d.]+ ([\d.]+) Td\s*\((?:SUPPLIER|GSTIN)\) Tj/g)]
      .map((m) => Number(m[1]));
    expect(drop.length).toBe(2);
    expect(Math.abs(drop[0]! - drop[1]!)).toBeLessThan(40);
  });
});

/* ── the placeholder that reached a customer ──────────────────────────
 * A real quotation printed "Force Majeure: {{company}} shall not be held
 * liable…". The name is substituted when terms are put on a document,
 * but one branch returned its set raw — and every quotation already
 * filed still carries the token, so the renderer has to stand the second
 * line of defence.
 */
describe("the seller token", () => {
  it("never prints on the page, even from a document that stored it", () => {
    const d = { ...doc, terms: ["Force Majeure: {{company}} shall not be held liable for delays."] };
    const totals = computeDocument(d, "Delhi");
    const model = buildDocumentModel({
      doc: d, settings, totals, docType: "quotation", template: DEFAULT_DOC_TEMPLATE,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const text = pdfText(
      new Uint8Array(renderDocumentPdf({ model, rows: totals.rows }).output("arraybuffer")),
    );
    expect(text).not.toContain("{{company}}");
    expect(text).toContain("TechZoid Technologies Private Limited shall not be held liable");
  });
});

/* ── the hole above the partner row ───────────────────────────────────
 * Reported: "in quotation too much empty space". The row is pinned to
 * the foot of page one, and the cursor used to be dropped to the foot
 * with it — so on a short quotation the signature card that belongs
 * under the grand total went to page two and left 90mm of white.
 */
describe("what follows the partner row on page one", () => {
  const shortQuote = () => {
    const d = { ...doc, items: [{ id: "1", desc: "Exchange Online (Plan 1)", qty: 3000, unit: "Nos", rate: 3366, gst: 18 }] };
    const totals = computeDocument(d, "Delhi");
    const model = buildDocumentModel({
      doc: d, settings, totals, docType: "quotation", template: DEFAULT_DOC_TEMPLATE,
      bankAccount: { name: "HDFC Bank Ltd", account: "50200045678901", ifsc: "HDFC0000123" },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    return renderDocumentPdf({ model, rows: totals.rows });
  };

  it("puts the signature on page one when there is room for it", () => {
    /* "For TechZoid…" is the signature card. On a four-line quotation it
       used to be the first thing on page two, under a page one that was
       two thirds white. */
    const page1 = pageStreams(new Uint8Array(shortQuote().output("arraybuffer")))[0] ?? "";
    expect(page1).toContain("For TechZoid");
  });

  it("keeps it off the logos", () => {
    /* The floor moves up to the row's top edge when the page is left
       open. Without that, the signature card prints over the partner
       wall — which is worse than the gap it was meant to fill. */
    const page1 = pageStreams(new Uint8Array(shortQuote().output("arraybuffer")))[0] ?? "";
    /* The row's artwork is a full-width image; the card is text. Both
       land on page one, and the card has to sit above the artwork. */
    const sign = [...page1.matchAll(/[\d.]+ ([\d.]+) Td\s*\(For TechZoid/g)].map((m) => Number(m[1]));
    expect(sign.length, "the signature card is on page one").toBeGreaterThan(0);

    /* Full width is how the partner row is told from the seal and the
       scan square, which are small and sit beside the signature. */
    const bands = [...page1.matchAll(/([\d.]+) 0 0 ([\d.]+) [\d.]+ ([\d.]+) cm/g)]
      .filter((m) => Number(m[1]) > 500)
      .map((m) => Number(m[3]) + Number(m[2]));
    expect(bands.length, "the partner row is on page one").toBeGreaterThan(0);

    /* PDF y runs up the page, so the signature's baseline has to be
       ABOVE the top edge of the highest full-width band below it. */
    expect(Math.min(...sign)).toBeGreaterThan(Math.max(...bands.filter((t) => t < Math.min(...sign) + 400)));
  });
});
