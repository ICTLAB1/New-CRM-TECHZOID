import { jsPDF } from "jspdf";
import { applyPlugin } from "jspdf-autotable";
import { DOC_FOOTER, DOC_GEM, DOC_MASTHEAD, DOC_PARTNERS, DOC_PARTNERS_ROW, type DocBand } from "../../assets/docBands";
import type { DocumentModel, LogoSlot, Pair } from "../../domain/documents/model";
import { STRIP_TITLES } from "../../domain/documents/model";
import { fitBox } from "../../domain/documents/model";
import type { ComputedRow } from "../../domain/tax/types";
import { BASE_FONT_PT, PADDING_MM } from "../../domain/documents/columns";
import { splitClause } from "../../domain/documents/clauses";
import { scanMatrix } from "../../domain/documents/scanCode";
import { hexToRgb, pdfSafeText } from "./text";
import { brandLogoFor } from "../../domain/documents/brandLogo";
import { arabicLabel } from "../../domain/documents/arabicLabels";
import { ARABIC_FONT, useArabicFont } from "./arabicFont";

/**
 * The quotation / proforma PDF, per the approved TechZoid design.
 *
 * It owns GEOMETRY ONLY — millimetres, fonts, rules, page breaks. Every
 * decision about what the document SAYS comes from the DocumentModel, which
 * the on-screen preview reads too. That split is what stops the two drifting
 * apart; putting a label or a figure in here instead of the model re-opens
 * the bug that took a byte-level comparison to find.
 *
 * Verify changes by rendering to an image (pdftoppm) and LOOKING at it, at
 * 1, 5, 10, 20 and 50+ line items. Measuring coordinates programmatically
 * gave false results repeatedly — both false failures and missed real
 * problems.
 */

/* jspdf-autotable ships as CJS and its default export is not reliably a
   callable across bundler/node interop. applyPlugin() patches jsPDF's
   prototype; it is idempotent, but guard anyway. */
let pluginApplied = false;
function ensureAutoTable(): void {
  if (pluginApplied) return;
  applyPlugin(jsPDF);
  pluginApplied = true;
}

type PdfWithAutoTable = jsPDF & {
  autoTable: (options: Record<string, unknown>) => void;
  lastAutoTable: { finalY: number };
};

export interface ImageAsset { src: string; w: number; h: number }

export interface DocImages {
  logo?: ImageAsset | null;
  qr?: ImageAsset | null;
  /** Keyed by the brand name as it appears on a line item, lower-cased. */
  brands?: Record<string, ImageAsset>;
}

export interface RenderOptions {
  model: DocumentModel;
  rows: ComputedRow[];
  images?: DocImages;
  /**
   * The Arabic typeface, base64, from loadArabicFont(). Present means this
   * document prints bilingually; absent means English only, which is what
   * almost every document is.
   *
   * It is passed in rather than fetched here because rendering is
   * synchronous and a network fetch is not. The caller waits for the font
   * before it asks for the PDF, and if it could not get one it asks for an
   * English document rather than for no document.
   */
  arabicFont?: string | null;
}

const A4 = { w: 210, h: 297 };
const M = 13;
const CW = A4.w - M * 2;

/* Clause typography, shared by the money block's terms column and the
   note blocks below it, so the same list does not set differently in two
   places on one page. */
const TERM_LEAD = 2.75;
const TERM_GAP = 0.6;
/* The footer band's type. Its HEIGHT is not fixed — it is measured per
   document from the closing line, which wraps (see the render function).
   Reserving a fixed 20mm for a 12mm band cost a whole page on short
   quotations; reserving too little collided with the rule. */
const FOOT_SIZE = 6.6;
const FOOT_LINE = 2.6;
const FOOT_GAP = 4;

/* Palette, from the design tokens.
 *
 * ONE COMPANY, ONE SET OF COLOURS. This document was navy (#0D2B55 with
 * blue-grey rules and a blue-tinted table head) while the app it is made
 * in is charcoal and orange and the email that carries it is near-black
 * and bronze — so a customer opened an orange-accented email, found a
 * blue PDF inside it, and the two did not look like the same business.
 * These are the app's own tokens: --shell, --ink, --rule, --surface-2 and
 * --accent, so the quotation, the covering email and the screen it was
 * written on finally agree.
 *
 * ACCENT IS USED ONCE, on the grand total. A neutral document with a
 * single point of colour reads as deliberate; colour spread across every
 * band reads as decoration. */
/*
 * One ink and one tint. Every band on the page -- the document number, the
 * BILL TO / SHIP TO caps, the item table head, the grand total -- is the same
 * navy, so nothing competes with the figures. An earlier draft gave the grand
 * total its own accent colour; two colours on one page read as decoration on a
 * commercial document, so it was taken back out.
 */
const BRAND = hexToRgb("#1B3A6E");   /* every filled band and heading — the supplied design's navy */
const ACCENT = BRAND;                /* the grand total: deliberately the same */
const INK = hexToRgb("#181818");     /* --ink */
const MUTED = hexToRgb("#6B6B68");   /* neutral grey, not blue-grey */
const BORDER = hexToRgb("#DEDEDC");  /* --rule */
const HEAD_BG = hexToRgb("#F0F3F7"); /* the one tint: summary + table head fill */

/* The design's accents. ORANGE carries the grand total and the left-hand
   card headers; the two tints separate "who it is billed to" from "where
   it ships". */
const D_ORANGE = hexToRgb("#F58220");
const D_TINT_WARM = hexToRgb("#FDF2E6");
const D_TINT_COOL = hexToRgb("#EEF4FB");
const D_LINE = hexToRgb("#DCE3EE");

/** The subtitle under the document's name, from the supplied design. */
const TITLE_SUB = "For Software Licensing & IT Solutions";

export function renderDocumentPdf(opts: RenderOptions): jsPDF {
  const { model: m, rows } = opts;
  const images = opts.images ?? {};

  ensureAutoTable();
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });

  /* THE ARABIC DECISION IS MADE ONCE, HERE. A document prints bilingually
     only if the font arrived; everything downstream reads this one flag,
     so there is no path on which Arabic is written with a font that cannot
     draw it. */
  const arabic = !!opts.arabicFont;
  if (arabic) useArabicFont(pdf, opts.arabicFont as string);

  /* Sanitise at the API boundary, once, rather than at every call site.
     Arabic survives it only on a document carrying the Arabic font — see
     the note in ./text. */
  const origText = pdf.text.bind(pdf);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdf.text = ((t: any, x: number, y2: number, o?: any) => origText(pdfSafeText(t, arabic), x, y2, o)) as typeof pdf.text;
  const origSplit = pdf.splitTextToSize.bind(pdf);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdf.splitTextToSize = ((t: any, w: number, o?: any) => origSplit(pdfSafeText(t, arabic), w, o)) as typeof pdf.splitTextToSize;

  /* The Arabic for a label, or "" — which every caller below treats as
     "print the English alone". A label nobody has translated, or one an
     admin has renamed in Settings, loses its Arabic rather than gaining
     somebody else's. */
  const ar = (label: string): string => (arabic ? arabicLabel(label) : "");

  /* ── the four fixed bands ────────────────────────────────────────────
   * The supplied design's masthead, partner block, GeM strip and footer are
   * artwork, not type: the ISO marks, the twenty partner logos and the two
   * office addresses are baked into them. That artwork is TECHZOID'S. Any
   * other company on this CRM would get TechZoid's addresses and TechZoid's
   * partner list printed on its own quotations, which is worse than a plain
   * header by a long way — so the bands are used for that company and every
   * other tenant keeps the typeset header it had.
   *
   * If TechZoid moves office or changes its certifications, the bands have
   * to be re-cut; Settings cannot reach inside a PNG. That trade is recorded
   * in src/assets/docBands.ts as well, where the artwork lives. */
  /* THE NAME IS NOT THE ENTITY. This tested the company name's first
     word, and "TECHZOID TECHNOLOGIES - F.Z.E" passes that test as
     readily as the Indian company does — so the UAE company's documents
     came out under artwork naming the Indian one, with its ISO marks and
     both its office addresses, none of which a setting can reach inside
     a PNG to correct. The model decides now, because the model is what
     knows which legal person is selling. */
  /* ── THE SAME LAYOUT, FROM TWO DIFFERENT SOURCES ─────────────────
  
     ARTWORK for the Indian company, whose masthead and footer were
     supplied as PNGs. TYPE for a legal arm, which gets the same bands
     drawn from its own details — because the supplied artwork has the
     Indian name, the ISO marks and both office addresses printed into
     it, and no setting can reach inside a PNG to correct any of them.
     PLAIN for every other tenant on this CRM, which has neither. */
  const ARTWORK_BANDS = m.header.suppliedArtwork
    && /^\s*techzoid\b/i.test(m.header.companyName);
  const TYPE_BANDS = m.header.typesetBands;
  /* Everything downstream — where the footer sits, how tall the closing
     line's reserve is, which fill the grand total takes — asks only
     whether there ARE bands, not which kind. That is the point: the
     geometry is the format, and the format is what was asked for. */
  const BANDED = ARTWORK_BANDS || TYPE_BANDS;
  const bandH = (b: DocBand): number => (b.h / b.w) * A4.w;
  const drawBand = (b: DocBand, yy: number, scale = 1): void => {
    const w = A4.w * scale;
    pdf.addImage(b.src, "PNG", (A4.w - w) / 2, yy, w, bandH(b) * scale, undefined, "FAST");
  };
  /* The footer is artwork now, so the closing line and the page number sit
     above it rather than at the foot of the sheet. */
  /* The typeset bands take the artwork's exact heights, so every
     measurement below is the same on both and neither needs a special
     case. */
  const FOOT_BAND_H = BANDED ? bandH(DOC_FOOTER) : 0;
  const HEAD_BAND_H = bandH(DOC_MASTHEAD);

  /* ── the footer band, measured before anything is laid out ──────────
     The closing line is a legal disclaimer of no fixed length, and the page
     number shares its baseline at the right edge. Both were drawn full-width
     — the closing centred on the page, the page number right-aligned — so a
     long closing ran straight through "Page 1 of 1".
     The page number's width is reserved, the closing wraps into what is
     left, and the band's height comes from the number of lines it actually
     takes. A FIXED reserve cannot be right for both: too small and a long
     closing overlaps or spills off the page, too large and every short
     document pays for space it never uses. */
  pdf.setFont("helvetica", "normal").setFontSize(FOOT_SIZE);
  /* Measured against a two-digit sample, because the real page count is not
     known until every page has been laid out. */
  const pageNoW = pdf.getTextWidth("Page 99 of 99");
  const closingW = Math.max(40, CW - pageNoW - FOOT_GAP * 2);
  const footLines: string[] = m.footer.closing
    ? (pdf.splitTextToSize(m.footer.closing, closingW) as string[])
    : [];
  /* Baseline of the LAST line, then up. 8mm from the foot of the page for
     one line, exactly as before, so a one-line closing is unchanged. */
  /* 8mm of air under the closing line is right when the closing line IS
     the foot of the page. With the artwork below it that 8mm is a gap
     between two things that both want to be at the bottom, and it is
     8mm the partner strip needs to print at full width. */
  const footBase = A4.h - (BANDED ? 3.4 : 8) - FOOT_BAND_H;
  const footTop = footBase - Math.max(0, footLines.length - 1) * FOOT_LINE;
  /* No rule above the closing line on the banded design: the artwork's
     own top edge already draws the line. */
  const footRule = footTop - (BANDED ? 1.5 : 4);
  /* What content must stay clear of. */
  const footReserve = A4.h - footRule + 2;

  let y = M;

  /*
   * WHERE CONTENT MUST STOP ON THE PAGE IN HAND.
   *
   * Normally the closing line, which is what footReserve measures. It
   * moves up on page one once the partner row has been drawn at the
   * foot with room left above it: anything written after that has to
   * stop at the row's top edge, or it prints straight over the logos.
   * Resets with every new page, because only page one carries that row.
   */
  let pageFloor = A4.h - footReserve;

  const need = (mm: number): void => {
    if (y + mm > pageFloor) {
      pdf.addPage();
      y = M;
      pageFloor = A4.h - footReserve;
    }
  };

  /** How much of the page in hand is left. */
  const roomLeft = (): number => pageFloor - y;

  const rule = (yy: number, x1 = M, x2 = M + CW, colour = BORDER, width = 0.2): void => {
    pdf.setDrawColor(...colour).setLineWidth(width).line(x1, yy, x2, yy);
  };

  /** Label : value rows, as the details and party blocks use. */
  const colonRows = (list: readonly Pair[], x: number, w: number, top: number, labelW: number, fs = 7): number => {
    let ry = top;
    for (const [k, v] of list) {
      if (v === undefined || v === null || v === "") continue;
      pdf.setFont("helvetica", "normal").setFontSize(fs).setTextColor(...MUTED);
      pdf.text(k, x, ry);
      pdf.text(":", x + labelW, ry);
      pdf.setFont("helvetica", "bold").setFontSize(fs).setTextColor(...INK);
      const lines = pdf.splitTextToSize(String(v), w - labelW - 3) as string[];
      pdf.text(lines, x + labelW + 3, ry);
      ry += lines.length * (fs * 0.42) + 1.6;
    }
    return ry;
  };

  /* ─────────────────────────── header ─────────────────────────── */
  function drawHeaderPlain(): void {
    const top = y;
    const rightW = 74;
    const rightX = M + CW - rightW;

    /* From the model, not from `images` — the preview reads the same field,
       so the two cannot show different company logos. */
    const logo = m.header.logo;
    if (logo) {
      const box = fitBox(logo, 46, 12);
      pdf.addImage(logo.src, "PNG", M, y, box.w, box.h, undefined, "FAST");
      y += box.h + 2;
    }

    /* With no logo uploaded, the legal name IS the mark — set larger to
       carry the top of the page on its own. There used to be a fixed
       "TECHZOID" wordmark here above it, which printed the company's name
       twice and printed the WRONG name for anyone who changes it in
       Settings. */
    /* How far right the left column actually reaches, measured line by
       line as it is drawn — the scan code needs to know, and guessing
       from the longest string is not the same question as measuring the
       font it is set in. */
    /* THE SQUARE HAS A COLUMN, IT IS NOT SQUEEZED IN.
       Measured on this company's real header, the contact line reaches
       104mm and the registration line 102mm — both well past where the
       square starts. A version of this that measured the lines and stood
       down when they were in the way put the code back at the foot of
       the page on every document TechZoid prints, which is the opposite
       of what was asked for. So the space is reserved first and the
       left column wraps into what is left.
       The company name and the tagline are NOT wrapped: they sit above
       the square and never meet it, and wrapping a 14pt company name
       onto two lines changes the whole head of the page. */
    const scanBox = m.scan ? SCAN_SIZE + SCAN_QUIET * 2 : 0;
    const scanX = m.scan ? rightX - 4 - scanBox : rightX;
    const leftW = scanX - 3 - M;

    /* A line is wrapped if it runs alongside the square, and left at full
       width if it is clear of it.
       THE RULE IS THE LINE'S OWN POSITION, not which line it is. An
       earlier version exempted the company name and the tagline on the
       reasoning that they sit above the square — which is true only
       with no logo uploaded. With one, the logo pushes both DOWN into
       the square's band, and the name was drawn at full width and then
       painted over by the square's white field: TechZoid's own
       quotations went out reading "TECHZOID TECHNOLOGIES PRIVATE LIM".
       Nothing here knows which line it is any more. */
    /* From the header's own top, NOT from y: y has already been advanced
       past the logo by this point, which put the band 15mm too low and
       made this whole check pass over the very line it was written for. */
    const scanTop = top + SCAN_TOP;
    const inScanBand = (at: number): boolean =>
      !!m.scan && at > scanTop - 1 && at < scanTop + scanBox + 1;

    /* CLEARANCE UNDER THE LOGO. pdf.text places a BASELINE, not a top, so
       `y + 1` put the company name's cap-height two and a half millimetres
       back up into the two-millimetre gap left under the logo — leaving
       about a fifth of a millimetre between the artwork and the name,
       which prints as the two touching. 3.2 puts the cap top a clear
       2.4mm below the logo. The no-logo case is left alone: there is
       nothing above it to collide with, and moving it would shift the
       header of every document that has no logo. */
    let ly = y + (logo ? 3.2 : 2);
    /* The last line's leading is the gap BELOW it, which the header does
       not owe: measuring the block to that point left six millimetres of
       air under the registration line and cost a full page on a document
       that ended one line short. The block ends a descender below its
       last baseline instead. */
    let lastLead = 0;
    const say = (text: string, lead: number): void => {
      /* An empty line is not a line. Without this, a company with no
         tagline printed nothing and still paid five millimetres for it,
         leaving a hole between its name and its address. */
      if (!text.trim()) return;
      const width = inScanBand(ly) ? leftW : CW;
      for (const out of pdf.splitTextToSize(text, width) as string[]) {
        pdf.text(out, M, ly);
        ly += lead;
        lastLead = lead;
      }
    };

    pdf.setFont("helvetica", "bold").setFontSize(logo ? 11 : 14).setTextColor(...BRAND);
    say(m.header.companyName.toUpperCase(), logo ? 4.6 : 5.5);
    pdf.setFont("helvetica", "normal").setFontSize(7.4).setTextColor(...MUTED);
    say(m.header.tagline, logo ? 5 : 5);

    pdf.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(...MUTED);
    for (const line of m.header.addressLines) say(line, 3.1);
    if (m.header.contactLine) say(m.header.contactLine, 3.4);
    if (m.header.registration.length) {
      pdf.setFont("helvetica", "bold").setFontSize(6.6).setTextColor(...INK);
      say(m.header.registration.join("     "), 3.4);
    }
    const leftBottom = ly - lastLead + 1.6;

    /* Title, number plaque, then the date/validity/revision/currency rows. */
    pdf.setFont("helvetica", "bold").setFontSize(19).setTextColor(...BRAND);
    pdf.text(m.title, M + CW, top + 6, { align: "right" });

    /* The Arabic title sits to the LEFT of the English, on the same
       baseline — not beneath it, where the number plaque already is.
       Measured rather than guessed, because the English title varies
       from "Invoice" to "Proforma Invoice". */
    const titleAr = ar(m.title);
    if (titleAr) {
      pdf.setFont(ARABIC_FONT, "normal").setFontSize(13).setTextColor(...MUTED);
      pdf.text(titleAr, M + CW - pdf.getTextWidth(m.title) - 3.5, top + 6, { align: "right" });
    }

    pdf.setFillColor(...BRAND);
    pdf.rect(rightX, top + 9, rightW, 8, "F");
    pdf.setFont("helvetica", "bold").setFontSize(10).setTextColor(255, 255, 255);
    pdf.text(m.number, rightX + rightW / 2, top + 14.6, { align: "center" });

    const metaTop = top + 20;
    const metaEnd = colonRows(m.header.meta, rightX, rightW, metaTop, 24, 7.4);

    /* Last, so it is measured against a left column that has finished
       being drawn. The header is as tall as the tallest of the three. */
    const scanEnd = drawHeaderScan(top, scanX);

    /* 2mm, not 3. The block already ends a descender below its last
       baseline, so the rule still sits comfortably clear of it — and the
       millimetre matters: with a logo uploaded this document finished
       0.6mm over the page and put the signature block on a sheet of its
       own. A millimetre of air nobody can see is not worth a page. */
    y = Math.max(leftBottom, metaEnd, scanEnd) + 2;
    rule(y, M, M + CW, BRAND, 0.7);
    y += 4;

    /* UAE office banner — a highlighted strip spanning the full width,
       directly under the navy rule, exactly as the reference shows it. */
    if (m.header.uaeOffice) {
      const hasReg = m.header.uaeOffice.regParts.length > 0;
      const bandH = hasReg ? 11 : 7;
      const textY = y + (hasReg ? 4.6 : 4.4);
      pdf.setFillColor(...HEAD_BG);
      pdf.rect(M, y, CW, bandH, "F");
      pdf.setDrawColor(...BORDER).setLineWidth(0.2).rect(M, y, CW, bandH, "S");
      pdf.setFont("helvetica", "bold").setFontSize(6.6).setTextColor(...BRAND);
      pdf.text("UAE OFFICE", M + 3, textY);
      pdf.setFont("helvetica", "normal").setFontSize(7).setTextColor(...INK);
      pdf.text(m.header.uaeOffice.addressLine, M + 26, textY);
      if (hasReg) {
        pdf.setFont("helvetica", "normal").setFontSize(6.6).setTextColor(...MUTED);
        pdf.text(m.header.uaeOffice.regParts.join("     "), M + 26, y + 8.6);
      }
      y += bandH + 4;
    }
  }

  /* ──────────────── details + bill to + ship to ──────────────── */
  function drawPartiesPlain(): void {
    /* One column for the details, then one per party — two on a quotation
       (Bill To, Ship To) and one on a purchase order (Supplier, since Bill
       To repeated the letterhead above it and Ship To repeated Bill To).
       Sized from the count rather than fixed, so adding or removing a box
       re-flows the grid instead of running off the page or leaving a hole:
       a purchase order lands on a clean two-column row without this
       function being told that anything changed.

       The details column is the widest: at four columns of equal width its
       longest value, the document number, wrapped mid-token as
       "TZ/PO/2026-27/0 007". Parties wrap gracefully at a line ending; a
       reference number does not. The gap tightens too, which buys back
       another 3mm across the row. */
    const wide = m.parties.length > 2;
    const gap = wide ? 4 : 5;
    const detailsShare = wide ? 1.15 : 1;
    const unit = (CW - gap * m.parties.length) / (detailsShare + m.parties.length);
    const detailsW = unit * detailsShare;
    const colW = unit;
    const top = y;

    pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...BRAND);
    pdf.text(m.detailsHeading, M, top + 4);
    const detailsEnd = colonRows(m.details, M, detailsW, top + 10, detailsW * 0.4, 7.2);

    /* Each party: navy header bar over a bordered box. */
    const boxEnds: number[] = [];
    m.parties.forEach((party, i) => {
      const x = M + detailsW + gap + i * (colW + gap);
      pdf.setFillColor(...BRAND);
      pdf.rect(x, top, colW, 6.4, "F");
      pdf.setFont("helvetica", "bold").setFontSize(7.4).setTextColor(255, 255, 255);
      pdf.text(party.heading, x + 3, top + 4.4);

      let py = top + 11;
      pdf.setFont("helvetica", "bold").setFontSize(8.4).setTextColor(...INK);
      const nameLines = pdf.splitTextToSize(party.name, colW - 6) as string[];
      pdf.text(nameLines, x + 3, py);
      py += nameLines.length * 3.5 + 0.5;

      pdf.setFont("helvetica", "normal").setFontSize(7.2).setTextColor(...MUTED);
      for (const line of party.lines) {
        const wrapped = pdf.splitTextToSize(line, colW - 6) as string[];
        pdf.text(wrapped, x + 3, py);
        py += wrapped.length * 3.1;
      }
      py += 1.5;
      py = colonRows(party.rows, x + 3, colW - 6, py, colW * 0.3, 7);
      boxEnds.push(py);
    });

    const boxBottom = Math.max(...boxEnds, top + 24) + 2;
    pdf.setDrawColor(...BORDER).setLineWidth(0.2);
    m.parties.forEach((_, i) => {
      const x = M + detailsW + gap + i * (colW + gap);
      pdf.rect(x, top, colW, boxBottom - top, "S");
    });

    y = Math.max(detailsEnd, boxBottom) + 5;
  }

  /* ─────────────────── reference strip ─────────────────── */
  function drawReferences(): void {
    const cells = m.references;
    if (!cells.length) return;
    const colW = CW / cells.length;
    need(16);
    const top = y;

    pdf.setFillColor(...HEAD_BG);
    pdf.rect(M, top, CW, 6.2, "F");
    pdf.setDrawColor(...BORDER).setLineWidth(0.2);
    pdf.rect(M, top, CW, 13.4, "S");
    rule(top + 6.2);

    cells.forEach((cell, i) => {
      const x = M + i * colW;
      if (i > 0) pdf.line(x, top, x, top + 13.4);
      pdf.setFont("helvetica", "bold").setFontSize(6.6).setTextColor(...BRAND);
      pdf.text(cell.label.toUpperCase(), x + colW / 2, top + 4.2, { align: "center" });
      pdf.setFont("helvetica", "normal").setFontSize(7.4).setTextColor(...INK);
      const value = (pdf.splitTextToSize(cell.value, colW - 6) as string[])[0] ?? "";
      pdf.text(value, x + colW / 2, top + 10.6, { align: "center" });
    });

    y = top + 13.4 + 5;
  }

  /* ───────────────────────── items ───────────────────────── */
  function drawItems(): void {
    const cols = m.items.columns;

    const columnStyles: Record<number, Record<string, unknown>> = {};
    cols.forEach((cd, i) => {
      const style: Record<string, unknown> = {
        cellWidth: cd.w,
        halign: cd.align,
        fontSize: cd.fontSize,
        cellPadding: PADDING_MM[cd.pad],
      };
      if (cd.mono) style["font"] = "courier";
      /* THE DESCRIPTION CELL IS BOLD, and its specification lines are
         redrawn light in didDrawCell — not the other way round.
         It used to be the other way round, and the product name came out
         clipped: autoTable wrapped the text using REGULAR metrics, then
         the first line was redrawn in BOLD, which is wider, so a name that
         just fitted ran past the cell and was cut off by the next column's
         fill. "Autodesk AutoCAD LT - single user, 1 year" reached the
         customer as "...1 yea".
         Wrapping in the font the line is actually drawn in is what fixes
         it, and the redraw now goes the safe way: regular is narrower than
         bold, so a continuation line can never outgrow the space its wrap
         was measured for. */
      if (cd.bold && cd.key !== "desc") style["fontStyle"] = "bold";
      if (cd.key === "desc") { style["fontStyle"] = "bold"; style["textColor"] = INK; }
      if (cd.muted) style["textColor"] = MUTED;
      columnStyles[i] = style;
    });

    const brandIndex = cols.findIndex((c) => c.key === "brand");
    const descIndex = cols.findIndex((c) => c.key === "desc");
    const brands = images.brands ?? {};

    (pdf as PdfWithAutoTable).autoTable({
      startY: y,
      /* ARABIC UNDER THE ENGLISH, on a second line in the same cell, rather
         than beside it: these columns are narrow and a Qty heading twice as
         wide pushes the figures around. A heading with no Arabic keeps its
         single line, so the row is as tall as its tallest cell and the rest
         simply sit higher. */
      head: [cols.map((cd) => {
        const a = ar(cd.head);
        return a ? `${cd.head}\n${a}` : cd.head;
      })],
      body: rows.map((row, i) => cols.map((cd) => pdfSafeText(cd.get(row, i), arabic))),
      margin: { left: M, right: M, bottom: footReserve },
      /* The header repeats on every page — a continuation page of bare
         numbers is unreadable. */
      showHead: "everyPage",
      /* Keep a line item whole. Splitting one leaves a page opening with an
         orphaned "For 10 Users" against empty price columns, which reads as
         a broken row rather than a continued one. */
      rowPageBreak: "avoid",
      theme: "grid",
      styles: {
        font: "helvetica", fontSize: BASE_FONT_PT, cellPadding: PADDING_MM.default.left,
        lineColor: BORDER, lineWidth: 0.15, textColor: INK,
        valign: "middle", overflow: "linebreak",
      },
      headStyles: {
        /* The whole head row, English included, is set in the Arabic face
           when the document is bilingual. Two typefaces on one line of
           headings read as a mistake; one face that can draw both does
           not. The body stays in the document's usual font. */
        ...(arabic ? { font: ARABIC_FONT } : {}),
        fillColor: BRAND, textColor: [255, 255, 255], fontStyle: "bold", fontSize: 6.2,
        halign: "center", valign: "middle", lineWidth: 0.15, lineColor: BRAND,
      },
      columnStyles,
      /* A brand with an approved logo asset draws it, fitted inside the cell
         with its aspect ratio preserved. A brand without one keeps its name
         as text — never a fabricated badge. */
      didDrawCell: (data: Record<string, unknown>) => {
        const section = data["section"] as string;
        const column = data["column"] as { index: number };
        const bodyRow = data["row"] as { index: number } | undefined;
        const cell = data["cell"] as {
          x: number; y: number; width: number; height: number; text: string[];
          styles: { fontSize: number; cellPadding: { top: number; left: number } };
        };
        if (section !== "body") return;

        /* The product name is already bold and dark, drawn by autoTable
           from the cell's own style. What is left is the SPECIFICATION
           underneath it — every line after the first — which the design
           sets lighter. Those are repainted here.
           A description with no specification has one line and nothing to
           repaint, which is the case that used to print a product name in
           the grey meant for specifications. */
        if (column.index === descIndex && cell.text.length > 1) {
          const fs = cell.styles.fontSize;
          const lead = fs * 0.3528 * 1.15;
          const px = cell.styles.cellPadding.left;
          const py = cell.styles.cellPadding.top;
          const top = cell.y + py + (cell.height - py * 2 - cell.text.length * lead) / 2;
          /* WHERE THE NAME ENDS, not simply "after the first line". A
             product name long enough to wrap occupies two lines and both
             are the name; greying from line two put half of it in the
             colour reserved for the specification beneath. Measured in the
             same bold the cell is set in, so the count matches the wrap
             autoTable actually performed. */
          pdf.setFont("helvetica", "bold").setFontSize(fs);
          const name = String(rows[bodyRow?.index ?? -1]?.desc ?? "");
          const nameLines = name
            ? (pdf.splitTextToSize(name, cell.width - px * 2) as string[]).length
            : 1;
          if (nameLines >= cell.text.length) return;
          const rest = cell.text.slice(nameLines);
          pdf.setFillColor(255, 255, 255);
          pdf.rect(cell.x + px - 0.3, top + lead * nameLines - 0.2, cell.width - px * 2 + 0.6, rest.length * lead + 0.6, "F");
          pdf.setFont("helvetica", "normal").setFontSize(fs).setTextColor(...MUTED);
          rest.forEach((line, li) => {
            pdf.text(line, cell.x + px, top + lead * (nameLines + li) + lead * 0.72);
          });
          return;
        }

        if (column.index !== brandIndex) return;
        /* The same resolver the preview uses, so the screen and the page
           the customer receives agree about which lines carry a logo. */
        const asset = brandLogoFor(cell.text.join(" ") || "", brands);
        if (!asset) return;
        const box = fitBox(asset, cell.width - 4, cell.height - 3);
        pdf.setFillColor(255, 255, 255);
        pdf.rect(cell.x + 0.4, cell.y + 0.4, cell.width - 0.8, cell.height - 0.8, "F");
        pdf.addImage(
          asset.src, "PNG",
          cell.x + (cell.width - box.w) / 2,
          cell.y + (cell.height - box.h) / 2,
          box.w, box.h, undefined, "FAST",
        );
      },
    });
    y = (pdf as PdfWithAutoTable).lastAutoTable.finalY + 5;
  }

  /* ──────────────── terms (left) + summary (right) ──────────────── */
  function drawMoneyBlock(): void {
    const sumW = 78;
    const sumX = M + CW - sumW;
    const leftW = CW - sumW - 7;
    /* A BILINGUAL ROW IS A TALLER ROW. The Arabic was first put after the
       English on the same line and it ran straight into the figure — the
       rendered page showed "AED 255.50" with Arabic printed over it. There
       is no room beside a label in a 78mm column that also carries an
       amount, so the Arabic goes under the English and the row grows. The
       box and the page break are both measured from this, so they follow. */
    const rowH = (BANDED ? 4.5 : 5.6) + (arabic ? 3.1 : 0);

    /* Measure BOTH columns before deciding where the block goes. Sizing the
       break from the summary alone let a fourteen-clause terms column run
       straight off the bottom of the page — 306mm on a 297mm sheet. */
    pdf.setFont("helvetica", "normal").setFontSize(6.2);
    const wrappedTerms = m.money.terms.map((t) => pdf.splitTextToSize(t, leftW - 6) as string[]);
    const termsH = wrappedTerms.length
      ? 9 + wrappedTerms.reduce((a, lines) => a + lines.length * TERM_LEAD + TERM_GAP, 0)
      : 0;

    /* ON A PURCHASE ORDER the left column holds the bill and delivery
       addresses, beside the totals, exactly as a distributor's own order
       sets them out. It was a blank half-page before: the terms that used
       to fill it moved to the annexure, and nothing else on a purchase
       order belongs in that space — the bank details deliberately do not
       print on a document where we are the buyer. */
    const addrH = m.money.terms.length ? 0 : footerAddressesHeight(M, leftW);

    const summaryRows = m.money.rows.length + (m.money.advance ? 1 : 0);
    const wordsH = m.money.amountInWords ? (BANDED ? 9 : 14) : 0;
    const summaryH = 6.4 + summaryRows * rowH + 9 + wordsH + 3;

    const usable = A4.h - M - footReserve;
    /* Keep the block whole when it can be: a grand total stranded alone on
       the next page is the one part of this document nobody may have to hunt
       for. When the terms alone are taller than a page they flow instead —
       clipping is never the answer. */
    if (Math.max(summaryH, termsH, addrH) <= usable) need(Math.max(summaryH, termsH, addrH));
    else need(summaryH);

    const top = y;

    /* ── summary ── */
    pdf.setFillColor(...HEAD_BG);
    pdf.rect(sumX, top, sumW, 6.4, "F");
    pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...BRAND);
    pdf.text("SUMMARY", sumX + 3, top + 4.4);

    let sy = top + 6.4;
    const line = (label: string, value: string, bold = false): void => {
      const tone = bold ? INK : MUTED;
      pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(7.4).setTextColor(...tone);
      pdf.text(label, sumX + 3, sy + 3.9);
      /* The Arabic goes after the English, far enough along not to collide
         with it, and stops short of the figure's column. */
      const lineAr = ar(label);
      if (lineAr) {
        pdf.setFont(ARABIC_FONT, "normal").setFontSize(6.6).setTextColor(...MUTED);
        pdf.text(lineAr, sumX + 3, sy + 7.2);
      }
      /* EVERY FIGURE IN THIS BLOCK IS BOLD, including the ones whose label
         is not. The label is a word somebody skims; the figure is the thing
         they check against their own sheet, and regular Courier at this
         size prints grey. Only the label's weight still says which row is
         the important one. */
      pdf.setFont("helvetica", "bold").setFontSize(7.4).setTextColor(...INK);
      pdf.text(value, sumX + sumW - 3, sy + 3.9, { align: "right" });
      sy += rowH;
      rule(sy, sumX, sumX + sumW);
    };

    for (const r of m.money.rows) line(r.label, r.value);
    if (m.money.advance) line(m.money.advance.label, m.money.advance.value, true);

    /* The one place colour appears. */
    /* THE LINE THE CUSTOMER ACTUALLY READS. It was the one row in the
       summary with no Arabic on it, which is the worst possible one to
       miss: everything above it was bilingual and the total was not.
       The band grows rather than the Arabic being squeezed in beside the
       figure, where it would have collided with the amount. */
    const grandAr = ar(m.money.grandLabel);
    const bandH = grandAr ? 12 : 9;
    pdf.setFillColor(...(BANDED ? D_ORANGE : ACCENT));
    pdf.rect(sumX, sy, sumW, bandH, "F");
    pdf.setFont("helvetica", "bold").setFontSize(8.4).setTextColor(255, 255, 255);
    pdf.text(m.money.grandLabel.toUpperCase(), sumX + 3, sy + 5.9);
    if (grandAr) {
      pdf.setFont(ARABIC_FONT, "normal").setFontSize(7);
      pdf.text(grandAr, sumX + 3, sy + 10.2);
    }
    pdf.setFont("helvetica", "bold").setFontSize(9);
    pdf.text(m.money.grandValue, sumX + sumW - 3, sy + 5.9, { align: "right" });
    sy += bandH;

    if (m.money.amountInWords) {
      pdf.setFont("helvetica", "bold").setFontSize(6.8).setTextColor(...BRAND);
      pdf.text("Amount in Words:", sumX + 3, sy + 4.5);
      pdf.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(...INK);
      const words = pdf.splitTextToSize(m.money.amountInWords, sumW - 6) as string[];
      pdf.text(words, sumX + 3, sy + 8);
      sy += 8 + words.length * 2.9 + 2;
    }
    pdf.setDrawColor(...BORDER).setLineWidth(0.2).rect(sumX, top, sumW, sy - top, "S");

    /* ── terms / bank details, flowing if they outgrow the page ── */
    let ly = top;
    if (wrappedTerms.length) {
      pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...BRAND);
      pdf.text("TERMS & CONDITIONS", M, ly + 4.4);
      ly += 9;
      wrappedTerms.forEach((lines, i) => {
        const h = lines.length * TERM_LEAD + TERM_GAP;
        if (ly + h > pageFloor) {
          pdf.addPage();
          ly = M;
          sy = M;
          pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...BRAND);
          pdf.text("TERMS & CONDITIONS (continued)", M, ly + 4.4);
          ly += 9;
        }
        pdf.setFont("helvetica", "normal").setFontSize(6.2).setTextColor(...INK);
        pdf.text(`${i + 1}.`, M, ly);
        pdf.text(lines, M + 5.5, ly);
        ly += h;
      });
    } else if (addrH) {
      ly = drawFooterAddressesAt(M, leftW, top);
    } else if (m.money.bank) {
      pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...BRAND);
      pdf.text(m.money.bank.heading, M, ly + 4.4);
      /* THE UPI SQUARE, beside the account it pays into — which on a
         proforma is this block, not the card lower down.
         It is the image the company uploaded and nothing else: a QR
         encodes a payee address, and a square this renderer composed
         itself, off by a character, is money arriving somewhere else with
         nothing on the page looking wrong. See BankAccountForm. */
      const upi = m.money.bank.upiQr || "";
      /* 28mm, not the 24 it started at. A bank's UPI square is dense and
         carries a logo over its middle, which spends error-correction
         headroom that a plain QR would have kept for a small print. This
         is the one image on the document that has to work on a phone
         camera at arm's length, in an office, from a printed page. */
      const upiSize = upi ? 28 : 0;
      /* The rows are measured against what is LEFT once the square has its
         place. Drawing it afterwards over a full-width column put the
         account name under the QR — which is the one row on a payment
         block nobody can afford to misread. */
      ly = colonRows(m.money.bank.rows, M, leftW - (upi ? upiSize + 5 : 0), ly + 10, 26, 7);
      if (upi) {
        const size = upiSize;
        const qx = M + leftW - size;
        const qy = top + 9;
        /* On white: a square read off a tint is a scan that sometimes
           works, which is worse than one that never does. */
        pdf.setFillColor(255, 255, 255);
        pdf.rect(qx - 1.5, qy - 1.5, size + 3, size + 3, "F");
        pdf.addImage(upi, "PNG", qx, qy, size, size, undefined, "FAST");
        pdf.setFont("helvetica", "bold").setFontSize(6.2).setTextColor(...BRAND);
        pdf.text("SCAN TO PAY", qx + size / 2, qy + size + 3.4, { align: "center" });
        ly = Math.max(ly, qy + size + 5);
      } else if (images.qr) {
        const box = fitBox(images.qr, 20, 20);
        pdf.addImage(images.qr.src, "PNG", M + leftW - box.w, top + 9, box.w, box.h, undefined, "FAST");
      }
    }

    y = Math.max(sy, ly) + (BANDED ? 2.5 : 4);
  }

  /* ─────────────────── HSN / SAC summary ─────────────────── */
  function drawHsnSummary(): void {
    if (!m.hsnSummary) return;
    const { columns, rows, totalRow } = m.hsnSummary;

    need(10 + (rows.length + 1) * 6);
    pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...BRAND);
    pdf.text("HSN / SAC SUMMARY", M, y + 4.4);
    y += 8;

    const columnStyles: Record<number, Record<string, unknown>> = {};
    columns.forEach((_, i) => {
      columnStyles[i] = { halign: i === 0 ? "left" : i === 2 ? "center" : "right" };
    });

    (pdf as PdfWithAutoTable).autoTable({
      startY: y,
      head: [columns],
      body: rows,
      foot: [totalRow],
      margin: { left: M, right: M, bottom: footReserve },
      showHead: "everyPage",
      theme: "grid",
      styles: {
        font: "helvetica", fontSize: 7, cellPadding: 1.6,
        lineColor: BORDER, lineWidth: 0.15, textColor: INK, valign: "middle",
      },
      headStyles: { fillColor: HEAD_BG, textColor: BRAND, fontStyle: "bold", fontSize: 6.6 },
      footStyles: { fillColor: HEAD_BG, textColor: INK, fontStyle: "bold", fontSize: 7 },
      columnStyles,
    });
    y = (pdf as PdfWithAutoTable).lastAutoTable.finalY + 5;
  }

  /* ─────────────────── bank details, below ─────────────────── *
   * ONLY WHEN THE MONEY COLUMN DID NOT TAKE THEM. That column prints the
   * terms if there are any and the bank details if there are not, so the
   * test is the terms, not the document type: a quotation's terms now live
   * on their own last page, which frees its column for the bank exactly as
   * a proforma's always was. Keyed off isProforma, this printed them twice
   * the moment that changed. */
  function drawBankDetails(): void {
    if (!m.money.bankBelow || !m.money.bank) return;
    const bank = m.money.bank;
    need(10 + bank.rows.length * 5);
    pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...BRAND);
    pdf.text(bank.heading, M, y + 4.4);
    y = colonRows(bank.rows, M, CW * 0.5, y + 10, 30, 7) + 4;
  }

  /* ──────────────── notes and terms below the money block ────────────────
   * A PROFORMA'S TERMS LIVE HERE. Its money-block column is given over to
   * the bank details — the thing a proforma exists to carry — so its terms
   * have nowhere else to go. The model built these blocks all along and
   * nothing drew them, so a proforma printed neither its terms nor its
   * payment instructions. */
  /* ─────────────────────────── clause typesetting ───────────────────────────
   * A clause sets as one paragraph with its heading run in bold at the
   * front — "Payment Terms: Payment shall be made ..." — because a schedule
   * of twenty terms is only usable if the one you want can be found without
   * reading the other nineteen.
   *
   * splitTextToSize cannot wrap this: it measures in a single font, and the
   * bold heading is wider than the same characters in regular. That is
   * exactly the mis-measurement that used to clip item descriptions. So the
   * first line is wrapped against the width the heading leaves and the rest
   * against the full width, word by word.
   *
   * Shared by the terms page and the proforma's terms block, so a clause
   * does not set one way on a quotation and another on a proforma.
   */
  const layoutClause = (text: string, width: number, size: number) => {
    const { label, body } = splitClause(text);
    pdf.setFont("helvetica", "bold").setFontSize(size);
    /* A measured space is under a millimetre at these sizes — a word gap,
       not the break between a heading and the sentence it heads. */
    const labelW = label ? pdf.getTextWidth(`${label}:`) + size * 0.19 : 0;
    pdf.setFont("helvetica", "normal").setFontSize(size);
    const lines: string[] = [];
    /* A LINE BREAK IN A CLAUSE IS KEPT. The body used to be split on all
       whitespace, so a clause carrying its own sub-clauses — "1.1 ...",
       "1.2 ..." — came out as one unbroken paragraph, which is unreadable
       in a schedule of terms and loses the structure a cross-reference
       like "subject to Clause 11.3" depends on. Every set shipped before
       this contains no newline at all, so none of them moves. */
    for (const segment of body.split("\n")) {
      let cur = "";
      for (const word of segment.split(/\s+/).filter(Boolean)) {
        /* The first line of the whole clause shares its row with the
           heading; every line after it has the column to itself. */
        const avail = lines.length === 0 ? width - labelW : width;
        const trial = cur ? `${cur} ${word}` : word;
        /* `!cur` keeps a word longer than the line from looping for ever;
           it overruns by design rather than disappearing. */
        if (!cur || pdf.getTextWidth(trial) <= avail) { cur = trial; continue; }
        lines.push(cur);
        cur = word;
      }
      if (cur) lines.push(cur);
    }
    return { label, labelW, lines };
  };

  const drawClause = (
    c: ReturnType<typeof layoutClause>, x: number, size: number, lead: number,
  ): void => {
    if (c.label) {
      pdf.setFont("helvetica", "bold").setFontSize(size).setTextColor(...BRAND);
      pdf.text(`${c.label}:`, x, y);
    }
    pdf.setFont("helvetica", "normal").setFontSize(size).setTextColor(...INK);
    c.lines.forEach((line, i) => {
      pdf.text(line, i === 0 ? x + c.labelW : x, y + i * lead);
    });
  };

  function drawNoteBlocks(): void {
    const SIZE = 6.2;
    for (const block of m.notes) {
      if (!block.lines.length) continue;
      const numbered = block.numbered !== false;
      const indent = numbered ? 5.5 : 0;
      const wrapped = block.lines.map((line) => layoutClause(line, CW - 6 - indent, SIZE));
      const headH = block.heading ? 9 : 0;
      /* The heading plus the first item, so a block never starts with its
         heading stranded at the foot of a page. */
      need(headH + wrapped[0]!.lines.length * TERM_LEAD + TERM_GAP);
      if (block.heading) {
        pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...BRAND);
        pdf.text(block.heading, M, y + 4.4);
        y += 9;
      }
      wrapped.forEach((c, i) => {
        const h = c.lines.length * TERM_LEAD + TERM_GAP;
        /* Flow rather than squeeze: twenty clauses do not fit under a full
           items table, and shrinking them to fit is how a term becomes
           unreadable. */
        need(h);
        if (numbered) {
          pdf.setFont("helvetica", "normal").setFontSize(SIZE).setTextColor(...INK);
          pdf.text(`${i + 1}.`, M, y);
        }
        drawClause(c, M + indent, SIZE, TERM_LEAD);
        y += h;
      });
      y += 2;
    }
  }

  /* ──────────────── the quotation's terms-and-acceptance page ────────────────
   * ITS OWN SHEET, and the last one. A quotation is an offer; the signature
   * that turns it into a contract belongs beside the terms it incorporates,
   * at a size somebody can actually read — not at 6.2pt beside a totals
   * box, wrapping wherever the items table left room.
   *
   * The page is built to survive being detached. Signed pages get pulled
   * out, scanned and emailed back on their own, so this one repeats the
   * number, the date and the amount, and says in its last line what it
   * belongs to. */
  function drawTermsPage(): void {
    const tp = m.termsPage;
    if (!tp) return;

    /* A SHEET OF ITS OWN ONLY WHEN THIS ONE IS SPENT. On the banded
       design the signature row and the partner bands can spill onto a
       second page and leave 170mm of it empty — and opening a third
       sheet for the terms then puts them on page three behind a page
       that is nine tenths white. They set below whatever is already
       there when there is a useful amount of page left.
       The typeset design keeps its clean break: nothing spills there. */
    if (!BANDED || roomLeft() < 120) {
      pdf.addPage();
      y = M;
    }

    pdf.setFont("helvetica", "bold").setFontSize(12.5).setTextColor(...BRAND);
    pdf.text(tp.title, A4.w / 2, y + 6, { align: "center" });
    y += 11;
    if (tp.issuer) {
      /* Whose terms these are. A page that arrives detached from the
         quotation carries the number in the line below; this says the
         name without anyone having to decode a document number. */
      pdf.setFont("helvetica", "bold").setFontSize(8).setTextColor(...INK);
      pdf.text(tp.issuer.toUpperCase(), A4.w / 2, y, { align: "center" });
      y += 4.8;
    }
    pdf.setFont("helvetica", "normal").setFontSize(7.4).setTextColor(...MUTED);
    pdf.text(tp.subtitle, A4.w / 2, y, { align: "center" });
    y += 4.5;
    rule(y, M, M + CW, BRAND, 0.5);
    y += 7;

    /* 7.4pt, not the column's 6.2: this page exists so the terms can be
       read before they are signed. */
    const NUM_W = 7;
    /* ONE SHEET IF IT WILL TAKE ONE, and the type gives up as little as it
       has to for that. Twenty-five purchase-order clauses at 7.4pt came to
       235mm, which ran six of them onto a third page with nothing else on
       it — a page a supplier has to be sent, file and look after for six
       clauses. Each step down is tried in turn and the first that fits is
       taken, so a document whose terms already fit is set at full size and
       nothing shrinks that did not have to.
       6.2pt is the floor. Below that the page stops being the thing it
       exists to be: terms a person can read before signing. Longer sets
       than that simply flow, as they did before. */
    const STEPS: Array<[size: number, lead: number, gap: number]> = [
      [7.4, 3.6, 2.2], [7.0, 3.4, 2.0], [6.6, 3.2, 1.9], [6.2, 3.0, 1.8],
    ];
    const room = roomLeft();
    const measureAll = ([size, lead, gap]: [number, number, number]): number => {
      let h = 0;
      for (const clause of tp.clauses) {
        h += layoutClause(clause, CW - NUM_W, size).lines.length * lead + gap;
      }
      for (const note of tp.notes) {
        h += layoutClause(note, CW - 6, size).lines.length * lead + 6 + 6;
      }
      /* The acceptance panel is a fixed block and the foot note is two
         lines; both have to land on the same sheet or there was no point
         shrinking the clauses. */
      if (tp.acceptance) {
        h += 10 + (pdf.splitTextToSize(tp.acceptance.statement, CW - 8) as string[]).length * 4 + 6 + 50 + 6;
      }
      h += (pdf.splitTextToSize(tp.footNote, CW) as string[]).length * 3.4 + 8;
      return h;
    };
    /* BACK TO FULL SIZE WHEN NOTHING FITS, not down to the floor. Shrinking
       buys nothing on a set that spills whatever size it is set at — it
       would only make a quotation's twenty-one clauses harder to read
       across the same two sheets they always took. */
    const [CLAUSE_SIZE, CLAUSE_LEAD, CLAUSE_GAP] =
      STEPS.find((step) => measureAll(step) <= room) ?? STEPS[0]!;

    for (let i = 0; i < tp.clauses.length; i++) {
      const c = layoutClause(tp.clauses[i]!, CW - NUM_W, CLAUSE_SIZE);
      const h = c.lines.length * CLAUSE_LEAD + CLAUSE_GAP;
      need(h);
      pdf.setFont("helvetica", "normal").setFontSize(CLAUSE_SIZE).setTextColor(...INK);
      pdf.text(`${i + 1}.`, M, y);
      drawClause(c, M + NUM_W, CLAUSE_SIZE, CLAUSE_LEAD);
      y += h;
    }

    /* Notes, after the numbered terms and set apart from them. A note that
       says the GeM bid conditions PREVAIL over these terms must not read
       as one of the terms it overrides, so it is boxed rather than
       numbered. */
    for (const note of tp.notes) {
      const PAD = 3;
      const c = layoutClause(note, CW - PAD * 2, CLAUSE_SIZE);
      const boxH = c.lines.length * CLAUSE_LEAD + PAD * 2;
      need(boxH + 8);
      y += 4;
      const top = y;
      pdf.setFillColor(...HEAD_BG);
      pdf.rect(M, top, CW, boxH, "F");
      pdf.setDrawColor(...BRAND).setLineWidth(0.8);
      pdf.line(M + 0.4, top, M + 0.4, top + boxH);
      y = top + PAD + 2.4;
      drawClause(c, M + PAD + 1.5, CLAUSE_SIZE, CLAUSE_LEAD);
      y = top + boxH + 2;
    }

    /* ---- acceptance ----
       Absent on a purchase order: the supplier signs the acknowledgement box
       on the order itself, and a second signature panel here would be asking
       for the same signature twice, on a sheet that is reference matter. */
    if (tp.acceptance) {
      const statement = pdf.splitTextToSize(tp.acceptance.statement, CW - 8) as string[];
      const SIGN_H = 50;
      const blockH = 10 + statement.length * 4 + 6 + SIGN_H;
      /* The whole block or none of it. An acceptance whose signature lines
         start on the next page is a page nobody can sign. */
      const pagesBefore = pdf.getNumberOfPages();
      need(blockH + 6);
      if (pdf.getNumberOfPages() !== pagesBefore) {
        /* It took a page of its own. The divider below separates the
           acceptance from the clauses above it — at the top of a fresh page
           there is nothing above it to separate, and a rule hanging there
           reads as the bottom of something missing. A continuation line
           says what this page belongs to instead, which is what a signing
           page sent on its own needs anyway. */
        pdf.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(...MUTED);
        pdf.text(`${tp.subtitle} — continued`, A4.w / 2, y + 2, { align: "center" });
        y += 6.5;
        rule(y, M, M + CW, BRAND, 0.5);
        y += 8;
      } else {
        y += 6;
        rule(y, M, M + CW, BORDER, 0.3);
        y += 7;
      }
      pdf.setFont("helvetica", "bold").setFontSize(9).setTextColor(...BRAND);
      pdf.text(tp.acceptance.heading, M, y);
      y += 6;
      pdf.setFont("helvetica", "normal").setFontSize(7.6).setTextColor(...INK);
      pdf.text(statement, M, y);
      y += statement.length * 4 + 7;

      /* Two columns, the customer on the left because they sign first. */
      const colW = (CW - 10) / 2;
      const cols: Array<{ x: number; forLine: string; party: string; seal: boolean }> = [
        { x: M, forLine: "For and on behalf of", party: tp.acceptance.customerName, seal: true },
        { x: M + colW + 10, forLine: "For and on behalf of", party: tp.acceptance.companyName, seal: false },
      ];
      const top = y;
      for (const col of cols) {
        let cy = top;
        pdf.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(...MUTED);
        pdf.text(col.forLine, col.x, cy);
        cy += 4.5;
        pdf.setFont("helvetica", "bold").setFontSize(8).setTextColor(...BRAND);
        pdf.text(pdf.splitTextToSize(col.party, colW) as string[], col.x, cy);
        /* Room to sign: a band above the rule, not a rule under the name.
           22, not 18, because our seal goes in it and a 22mm seal in an
           18mm band has to hang out of one end of it. */
        cy += 22;
        /* OURS IS ALREADY STAMPED. This sheet goes to the customer to sign
           and return, so their column is left clear for their own seal —
           that is what the "Company Seal" label beneath it is asking for.

           CLEAR OF THE RULE, unlike the seal on the signature band of page
           one. There the overlap is right: a real seal is pressed over a
           signature and one floating clear of it looks pasted on. Here the
           rule is not a decoration, it is the line a person has to sign,
           and ours was printed straight through it — across the space the
           customer needs, on the one page of the document we are asking
           them to sign and send back. */
        if (!col.seal && m.signature.stamp) {
          const box = fitBox(m.signature.stamp, 19, 19);
          pdf.addImage(
            m.signature.stamp.src, "PNG",
            col.x + colW - box.w - 2, cy - box.h - 2,
            box.w, box.h, undefined, "FAST",
          );
        }
        rule(cy, col.x, col.x + colW, INK, 0.3);
        cy += 4;
        pdf.setFont("helvetica", "normal").setFontSize(6.6).setTextColor(...MUTED);
        pdf.text("Authorised Signatory", col.x, cy);
        cy += 5.5;
        for (const field of tp.acceptance.fields) {
          pdf.text(field + ":", col.x, cy);
          rule(cy + 0.8, col.x + 16, col.x + colW, BORDER, 0.2);
          cy += 5.5;
        }
        if (col.seal) {
          pdf.setFont("helvetica", "italic").setFontSize(6.4).setTextColor(...MUTED);
          pdf.text(tp.acceptance.sealLabel, col.x + colW, cy - 1, { align: "right" });
        }
      }
      y = top + SIGN_H;
    }

    const foot = pdf.splitTextToSize(tp.footNote, CW) as string[];
    need(foot.length * 3.4 + 6);
    y += 4;
    rule(y, M, M + CW, BORDER, 0.2);
    y += 4;
    pdf.setFont("helvetica", "italic").setFontSize(6.4).setTextColor(...MUTED);
    pdf.text(foot, M, y);
    /* The bands are drawn after this now, so the cursor has to end up
       below the footnote rather than on its baseline. */
    y += foot.length * 3.4 + 2;
  }

  /* ─────────────────────────── the scan code ───────────────────────────
   * A QR of the document's own number, so a printed page can be found in
   * the CRM by pointing a camera at it rather than typing a number off a
   * creased sheet.
   *
   * DRAWN AS MERGED RUNS, not one rectangle per module. A 25x25 code is
   * 625 rectangles drawn separately, and adjacent ones leave hairline
   * white seams where the PDF rasterises their shared edge — on screen it
   * looks like a dusting of noise and a phone reads it as damage. Each row
   * of dark modules becomes one rectangle, overlapping its neighbours by a
   * fiftieth of a millimetre.
   *
   * The white field around it is not decoration either: a QR needs a quiet
   * zone to be found at all, and a code butted against the page's own
   * content is a code that reads only sometimes.
   */
  const SCAN_QUIET = 2;
  /* How far below the header's top the square starts: level with the
     number plaque, clear of the title and tagline above it. */
  const SCAN_TOP = 10;
  /* 24mm. THE HEADER'S HEIGHT IS THE BUDGET: it is as tall as its meta
     rows — date, validity, revision, currency — which reach about 39mm
     below the top. 10 + 24 + two 2mm quiet margins is 38. A first
     attempt at 26mm with "Scan in the CRM" underneath came to 44mm and
     pushed the signature block onto a page of its own. */
  const SCAN_SIZE = 24;
  /* 15mm, the height of the reference card it sits beside, so the two line
     up as one row. A 15mm square of this density reads off a phone held a
     hand's width away, which is how a verification square is used. */
  const SCAN_HEAD = 15;

  /**
   * The square itself, white field and all. Returns the size of the whole
   * box so a caller can lay out around it.
   *
   * The quiet zone is not decoration: a QR needs white around it to be
   * found at all, and one butted against the page's own content reads
   * only sometimes.
   */
  const paintScanSquare = (payload: string, x: number, yTop: number, size: number): number => {
    const box = size + SCAN_QUIET * 2;
    const modules = scanMatrix(payload);
    const n = modules.length;
    const cell = size / n;
    const x0 = x + SCAN_QUIET;
    const y0 = yTop + SCAN_QUIET;

    pdf.setFillColor(255, 255, 255);
    pdf.rect(x, yTop, box, box, "F");
    pdf.setFillColor(...INK);
    for (let r = 0; r < n; r++) {
      const row = modules[r]!;
      let c = 0;
      while (c < n) {
        if (!row[c]) { c += 1; continue; }
        let run = 1;
        while (c + run < n && row[c + run]) run += 1;
        pdf.rect(x0 + c * cell, y0 + r * cell, cell * run + 0.02, cell + 0.02, "F");
        c += run;
      }
    }
    return box;
  };

  /**
   * THE USUAL PLACE: the top right, beside the number it carries.
   *
   * Big enough to read off a phone held at arm's length, and where
   * somebody looks first. It sits in the gap between the company's own
   * details and the number plaque, so it costs the page no height in the
   * ordinary case — the header is already as tall as its meta rows.
   *
   * IT MEASURES BEFORE IT DRAWS. That gap belongs to the left column: a
   * company with a long address or a second registration number can fill
   * it, and a QR laid over the company's own GSTIN is worse than a QR
   * somewhere less convenient. `leftRight` is how far the left column
   * actually reached, measured as it was drawn. With no room the square
   * is not drawn here at all and falls through to the signature band.
   *
   * @returns how far down the page it reached, for the header's own height
   */
  function drawHeaderScan(top: number, x: number): number {
    if (!m.scan) return top;
    /* 24mm, and no caption under it.
       THE HEADER'S HEIGHT IS THE BUDGET. It is as tall as its meta rows
       — date, validity, revision, currency — which reach about 39mm
       below the top, and the page beneath it is full: a first attempt at
       26mm with "Scan in the CRM" underneath came to 44mm and pushed the
       signature block onto a page of its own. So the square is sized to
       the space that already exists rather than taking more, and the
       words go without. The number plaque is two centimetres away and a
       square beside a document number is not cryptic. */
    const box = SCAN_SIZE + SCAN_QUIET * 2;
    const yTop = top + SCAN_TOP;
    paintScanSquare(m.scan.payload, x, yTop, SCAN_SIZE);
    return yTop + box;
  }

  /* ─────────────────────── signature block ─────────────────────── */
  /** How tall the acceptance box alone comes out — see drawSignature. */
  function acceptanceHeight(): number {
    const fieldCount = m.signature.acceptance?.fields.length ?? 0;
    return m.signature.acceptance ? 8 + fieldCount * 7 + 5 : 0;
  }

  function drawSignature({ signatureBlock = true, width = 0 } = {}): void {
    /* Sized from the number of fields, not fixed: a purchase order's
       acknowledgement asks for four (it wants the signatory's designation
       too), and at a fixed height the last field's rule ran through the
       "Company Seal" label. */
    const fieldCount = m.signature.acceptance?.fields.length ?? 0;
    /* ROOM FOR THE STAMP, when there is one. The band between "For
       {company}" and the signatory's rule is about 12mm at the default
       height — a 26mm seal dropped into that would print over the rule,
       the name and whatever follows the block. */
    const stamp = m.signature.stamp;
    const accH = m.signature.acceptance ? 8 + fieldCount * 7 + 5 : 0;
    /* WITHOUT THE SIGNATURE BLOCK the box is only as tall as its own
       fields: the extra height exists to give the seal and the signatory's
       rule somewhere to go, and neither is being drawn. */
    const boxH = signatureBlock ? Math.max(accH || 26, stamp ? 40 : 0) : accH;
    need(boxH);
    const top = y;

    if (m.signature.acceptance) {
      /* Narrowed by the caller when the box shares a row with the signature
         card rather than sitting under it — see the purchase-order branch
         of the compose block. */
      const accW = width || CW * 0.55;
      pdf.setDrawColor(...BORDER).setLineWidth(0.2).rect(M, top, accW, boxH, "S");
      pdf.setFont("helvetica", "bold").setFontSize(7.2).setTextColor(...BRAND);
      pdf.text(m.signature.acceptance.heading.toUpperCase(), M + 3, top + 5);
      let fy = top + 11;
      pdf.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(...MUTED);
      for (const field of m.signature.acceptance.fields) {
        pdf.text(field + ":", M + 3, fy);
        rule(fy + 1, M + 20, M + accW - 3);
        fy += 7;
      }
      pdf.setFont("helvetica", "italic").setFontSize(6.2).setTextColor(...MUTED);
      pdf.text(m.signature.acceptance.sealLabel, M + accW - 3, top + boxH - 3, { align: "right" });
    }

    /* ── THE SIGNATURE BLOCK, WHICH IS NOT ALWAYS THIS FUNCTION'S JOB ──
       On the typeset design it is: "For {company}", a band to sign in and
       the signatory's line, drawn whether or not an acceptance box went
       beside it, because otherwise a document leaves the building having
       never had one printed at all.

       On the banded design the signature and the seal have already gone
       out beside the bank card, so drawing them again here put TWO
       identical signature blocks, each with its own seal, one under the
       other on the same page. That is what this flag is for; the caller
       that already drew them turns it off. */
    if (!signatureBlock) {
      y = top + boxH + 4;
      return;
    }
    pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...BRAND);
    pdf.text(m.signature.forLine, M + CW, top + 5, { align: "right" });

    /* THE STAMP GOES ON BEFORE THE RULE AND THE NAME, so those stay
       legible where it overlaps them — which it should: a seal that floats
       clear of the signature looks pasted on, and a real one is pressed
       over it. Kept left of the signatory's name, and clear of the
       acceptance box, which ends at 55% of the column. */
    const lineY = top + boxH - 8;
    if (stamp) {
      /* BELOW the "For {company}" line, which is drawn at top + 5 — the
         first attempt started at top + 2 and printed the seal straight
         through the company's own name. */
      const box = fitBox(stamp, 24, 24);
      pdf.addImage(stamp.src, "PNG", M + CW - 62, top + 9, box.w, box.h, undefined, "FAST");
    }
    rule(lineY, M + CW - 62, M + CW);
    pdf.setFont("helvetica", "bold").setFontSize(7).setTextColor(...INK);
    pdf.text(m.signature.signatoryName || "Authorised Signatory", M + CW, lineY + 4, { align: "right" });
    if (m.signature.signatoryName && m.signature.signatoryDesignation) {
      pdf.setFont("helvetica", "normal").setFontSize(6.4).setTextColor(...MUTED);
      pdf.text(m.signature.signatoryDesignation, M + CW, lineY + 7.4, { align: "right" });
    }

    y = top + boxH + 4;
  }

  /* ─────────────────── partner / ISO strips ─────────────────── */
  /**
   * Shrink a string until it fits.
   *
   * `mode` matters: text drawn on ONE line must be measured whole, and text
   * allowed to wrap need only fit its longest word. Measuring the longest
   * word for a single-line label let "ISO/IEC 27001:2022" — two words that
   * each fit — run straight into the next certification's ring.
   */
  function fitFont(text: string, maxW: number, start: number, mode: "line" | "wrap", floor = 3.4): number {
    let size = start;
    while (size > floor) {
      pdf.setFontSize(size);
      const measured = mode === "line"
        ? pdf.getTextWidth(text)
        : Math.max(...text.split(/\s+/).map((w) => pdf.getTextWidth(w)));
      if (measured <= maxW) break;
      size -= 0.15;
    }
    return size;
  }

  function drawStrips(): void {
    const groups = [
      { key: "designations" as const, title: STRIP_TITLES.designations, slots: m.strips.designations, flex: 1.05 },
      { key: "partners" as const, title: STRIP_TITLES.partners, slots: m.strips.partners, flex: 1.15 },
      { key: "certifications" as const, title: STRIP_TITLES.certifications, slots: m.strips.certifications, flex: 1.5 },
    ].filter((g) => g.slots.length);
    if (!groups.length) return;

    const totalFlex = groups.reduce((a, g) => a + g.flex, 0);

    /* Slots WRAP. A company that supplies a dozen brands cannot show them in
       one row: nine names across a 57mm column is 6mm each, which is not a
       logo, it is a smudge. Each group lays its slots out in a grid whose
       columns are however many fit at a legible width. */
    const MIN_SLOT_W = 15;
    /* One row keeps 20mm, which is what a circular certification mark needs
       to stay readable. Extra rows are wordmarks and wide logos, which do
       not. */
    const SINGLE_ROW_H = 20;
    const EXTRA_ROW_H = 9.5;

    const laid = groups.map((g) => {
      const w = (CW * g.flex) / totalFlex;
      const perRow = Math.max(1, Math.min(g.slots.length, Math.floor(w / MIN_SLOT_W)));
      const rows = Math.ceil(g.slots.length / perRow);
      return { ...g, w, perRow, rows, needH: rows === 1 ? SINGLE_ROW_H : rows * EXTRA_ROW_H };
    });

    const bandH = Math.max(...laid.map((g) => g.needH));
    const stripH = bandH + 7;
    need(stripH + 3);
    const top = y;

    pdf.setDrawColor(...BORDER).setLineWidth(0.2).rect(M, top, CW, stripH, "S");

    let x = M;
    laid.forEach((group, gi) => {
      const w = group.w;
      if (gi > 0) pdf.line(x, top, x, top + stripH);

      pdf.setFont("helvetica", "bold").setFontSize(5.8).setTextColor(...BRAND);
      pdf.text(group.title, x + w / 2, top + 4, { align: "center" });

      const slotW = w / group.perRow;
      const bandTop = top + 6;
      /* Rows share the band evenly, so a wrapped group stays centred in it
         rather than hanging from the top. */
      const rowH = bandH / group.rows;
      /* Keyed, not matched on the heading text. A string match here meant
         renaming a heading silently changed how its slots were drawn. */
      const isCertGroup = group.key === "certifications";

      group.slots.forEach((slot: LogoSlot, si) => {
        const row = Math.floor(si / group.perRow);
        const col = si % group.perRow;
        /* A short last row is centred under the ones above, not left-aligned
           with a gap beside it. */
        const inRow = Math.min(group.perRow, group.slots.length - row * group.perRow);
        const rowW = inRow * slotW;
        const sx = x + (w - rowW) / 2 + col * slotW;
        const cx = sx + slotW / 2;
        const cellTop = bandTop + row * rowH;

        if (slot.src) {
          /* Approved artwork, fitted with its aspect ratio preserved. */
          /* Without a natural size the aspect ratio is unknown, so fall back
             to filling the box rather than guessing and distorting. */
          const natural = slot.w && slot.h ? { w: slot.w, h: slot.h } : null;
          /* Cap the height well below the band. Fitting to the full band let
             a square mark (HP) render at twice the optical weight of a wide
             one (Acer) beside it, which reads as favouritism rather than as
             aspect ratio being preserved. */
          /* A near-square mark gets the full band; a wide one stays capped,
             or a square logo (HP) renders at twice the optical weight of a
             wide one (Acer) beside it, which reads as favouritism rather
             than as aspect ratio being preserved. */
          const ratio = natural ? natural.w / natural.h : 3;
          const capH = ratio < 1.4 ? rowH - 1 : 8.5;
          const box = fitBox(natural, slotW - 5, Math.min(rowH - 1, capH));
          pdf.addImage(slot.src, "PNG", cx - box.w / 2, cellTop + (rowH - box.h) / 2, box.w, box.h, undefined, "FAST");
          return;
        }

        if (isCertGroup) {
          /* Plain, text-only presentation — the standard's name, and its
             licence/certificate number beneath, centred. No ring: the
             approved reference shows certifications this way, not as a
             medallion. */
          pdf.setFont("helvetica", "bold").setTextColor(...BRAND);
          pdf.setFontSize(fitFont(slot.text, slotW - 3, 6.2, "wrap", 4.2));
          const titleLines = (pdf.splitTextToSize(slot.text, slotW - 3) as string[]).slice(0, 2);
          const titleY = cellTop + rowH / 2 + (slot.certNo ? -1.4 : 0.8) - (titleLines.length > 1 ? 1 : 0);
          pdf.text(titleLines, cx, titleY, { align: "center" });
          if (slot.certNo) {
            pdf.setFont("helvetica", "normal").setFontSize(5.6).setTextColor(...MUTED);
            pdf.text(slot.certNo, cx, titleY + titleLines.length * 2.6 + 1.8, { align: "center" });
          }
          return;
        }

        /* No asset and not a certification: the name, shrunk to fit rather
           than broken mid-word. */
        pdf.setFont("helvetica", "bold").setTextColor(...INK);
        pdf.setFontSize(fitFont(slot.text, slotW - 3, 6.4, "wrap", 4.2));
        const lines = pdf.splitTextToSize(slot.text, slotW - 3) as string[];
        pdf.text(lines.slice(0, 2), cx, cellTop + rowH / 2 + (lines.length > 1 ? -0.8 : 0.8), { align: "center" });
      });
      x += w;
    });

    y = top + stripH + 3;
  }

  /* ════════════════ the supplied design, page one ════════════════ */

  /** Masthead artwork, the document's name, and the reference card. */
  /**
   * The masthead, drawn rather than placed.
   *
   * SAME BAND, SAME HEIGHT, SAME WEIGHT as the supplied artwork, so
   * everything measured from it below is unchanged. What differs is
   * where the words come from: the model, which knows which legal
   * person is selling, instead of a picture that has one company's name
   * baked into it forever.
   *
   * THE LOGO SITS ON A WHITE PLATE. The supplied F.Z.E wordmark is
   * black type with a blue-and-orange mark, drawn to sit on white; on
   * the navy band it would be very nearly invisible — checked against
   * a navy swatch before writing this, not assumed. Recolouring it to a
   * white knockout would be modifying the logo, which the brand rules
   * forbid outright, so the band gives it the background it was drawn
   * for instead. A supplied white version would let this plate go.
   */
  function drawMastheadTypeset(): void {
    const H = HEAD_BAND_H;

    /* A LIGHT BAND, BECAUSE THE WORDMARK IS DARK.
    
       The first version filled this band navy, like the supplied
       artwork, and set the logo on a white plate so it stayed legible.
       The plate read as a white box stuck on the design, so it is gone
       — and with it the navy, because the two go together: the supplied
       F.Z.E wordmark is black type with a blue-and-orange mark, drawn
       for a white ground, and on navy without a plate it does not fade,
       it disappears. The file itself is transparent: checked, 31.7% of
       its pixels opaque, corner alpha 0. The white was never in the
       logo.
    
       Knocking the wordmark out to white would solve it the other way,
       and is exactly what the brand rules forbid — and it would throw
       away the blue and orange that are the mark's only colour. So the
       band takes the ground the logo was drawn for, and carries the
       navy in its rule and its type instead of its fill. */
    pdf.setFillColor(252, 252, 253);
    pdf.rect(0, 0, A4.w, H, "F");

    /* The navy and the orange still close the band, as they do on the
       supplied design — moved from the fill into the keyline. */
    pdf.setFillColor(...BRAND);
    pdf.rect(0, H - 2.2, A4.w, 2.2, "F");
    pdf.setFillColor(...D_ORANGE);
    pdf.rect(0, H - 2.2, A4.w * 0.34, 2.2, "F");

    let textX = M;
    const logo = m.header.logo;
    if (logo) {
      const box = fitBox(logo, 52, 15);
      pdf.addImage(
        logo.src, "PNG", M, (H - 2.2 - box.h) / 2, box.w, box.h, undefined, "FAST",
      );
      textX = M + box.w + 8;
    }

    /* A hairline between the mark and the words, so the two read as one
       lockup rather than as two things that happen to be adjacent. */
    if (logo) {
      pdf.setDrawColor(214, 221, 232).setLineWidth(0.3);
      pdf.line(textX - 4, 6, textX - 4, H - 6.5);
    }

    const midY = (H - 2.2) / 2;
    pdf.setTextColor(...BRAND).setFont("helvetica", "bold").setFontSize(
      fitFont(m.header.companyName, A4.w - M - textX, 12.5, "line", 8),
    );
    pdf.text(m.header.companyName, textX, midY - 0.4);

    const sub = m.header.registration.join("  \u00b7  ");
    if (sub) {
      pdf.setFont("helvetica", "normal").setFontSize(7.4).setTextColor(108, 122, 143);
      pdf.text(sub, textX, midY + 4.4);
    }
    pdf.setTextColor(0, 0, 0);
  }

  /**
   * The footer band, drawn rather than placed.
   *
   * The supplied footer prints the India office AND the UAE office side
   * by side, with the Indian website, mailbox and telephone number. On
   * an F.Z.E document that is a different company's contact block under
   * the F.Z.E name, inviting a reply to the wrong legal entity — so
   * this prints the issuing arm's office and nobody else's.
   */
  function drawFooterTypeset(yy: number): void {
    const H = FOOT_BAND_H;
    pdf.setFillColor(...BRAND);
    pdf.rect(0, yy, A4.w, H, "F");
    pdf.setFillColor(...D_ORANGE);
    pdf.rect(0, yy, A4.w, 1.2, "F");

    const label = (t: string, x: number, yb: number) => {
      pdf.setFont("helvetica", "bold").setFontSize(7.2).setTextColor(...D_ORANGE);
      pdf.text(t.toUpperCase(), x, yb);
    };
    const lines = (ls: string[], x: number, yb: number, w: number) => {
      pdf.setFont("helvetica", "normal").setFontSize(7.4).setTextColor(236, 242, 250);
      let yy2 = yb;
      for (const l of ls) {
        for (const part of pdf.splitTextToSize(l, w) as string[]) {
          pdf.text(part, x, yy2);
          yy2 += 3.3;
        }
      }
    };

    const colW = (CW - 10) / 2;
    /* The office's own country, not a slice of the company name. The
       first attempt stripped "TECHZOID TECHNOLOGIES - " off the front
       and labelled the block "F.Z.E OFFICE", which is a legal form,
       not a place. The last address line is the country, which is what
       the supplied design labels these blocks with. */
    const country = m.header.addressLines[m.header.addressLines.length - 1] ?? "";
    const place = /,/.test(country) ? country.split(",").pop()!.trim() : country.trim();
    label((place || "Registered") + " Office", M, yy + 6.4);
    lines(m.header.addressLines, M, yy + 10.2, colW);

    const rx = M + colW + 10;
    label("Contact", rx, yy + 6.4);
    lines(m.header.contactLine.split(" · ").filter(Boolean), rx, yy + 10.2, colW);

    pdf.setTextColor(0, 0, 0);
  }

  function drawHeaderBanded(): void {
    if (TYPE_BANDS) drawMastheadTypeset();
    else drawBand(DOC_MASTHEAD, 0);
    const top = HEAD_BAND_H + 3;

    /* The number, the two dates and the revision — the four the design
       puts in the card. Taken from the model's own labels so a proforma
       says "Proforma No." and a purchase order "PO No.", rather than a
       word hardcoded from one company's quotation. */
    const revision = m.header.meta.find(([k]) => /revision/i.test(k));
    const cells: Pair[] = [
      [m.details[0]?.[0] ?? "No.", m.number],
      ...m.details.slice(1, 3),
      ...(revision ? [revision] : []),
    ];
    /* THE SCAN SQUARE, TOP RIGHT. On a purchase order it used to sit in the
       signature row half way down the sheet, which is where it was put when
       the masthead went over to artwork and the top right stopped being
       free. It is free: the reference card does not need the full 116mm,
       and a verification square belongs at the head of the document, not
       beside a signature. The cells give up 5mm each to pay for it. */
    const headScan = m.isPurchaseOrder && m.scan ? SCAN_HEAD : 0;
    const headScanBox = headScan ? headScan + SCAN_QUIET * 2 : 0;
    const cardW = Math.min(118 - headScanBox, cells.length * (headScan ? 24 : 29));
    const cardX = M + CW - headScanBox - (headScan ? 4 : 0) - cardW;
    const cardH = 15;
    if (headScan) {
      paintScanSquare(m.scan!.payload, M + CW - headScanBox, top, headScan);
    }

    /* THE TITLE IS FITTED TO WHAT THE CARD LEAVES. At a fixed 25pt
       "PROFORMA INVOICE" ran straight under the card and the document
       announced itself as "PROFORMA INV". */
    /* The Arabic sits after the English on the title's own baseline — under
       it is the subtitle and to its right the reference card, so beside it
       is the only free space.

       ITS WIDTH IS RESERVED BEFORE THE ENGLISH IS SIZED. fitFont grows the
       title to fill the space it is given, so measuring the Arabic
       afterwards and hoping it fits does not work: the first attempt did
       exactly that and the rendered page showed "عرض سعر" running under
       the reference card with its first letters cut off. Taking the Arabic
       out of the budget first makes the English a little smaller on a
       bilingual document and leaves both whole. */
    const titleAr = ar(m.title);
    let titleBudget = cardX - M - 5;
    let titleArW = 0;
    if (titleAr) {
      pdf.setFont(ARABIC_FONT, "normal").setFontSize(12);
      titleArW = pdf.getTextWidth(titleAr);
      titleBudget -= titleArW + 4;
    }
    pdf.setFont("helvetica", "bold").setTextColor(...BRAND);
    pdf.setFontSize(fitFont(m.title.toUpperCase(), titleBudget, 25, "line", 11));
    pdf.text(m.title.toUpperCase(), M, top + 9);
    if (titleAr) {
      const titleW = pdf.getTextWidth(m.title.toUpperCase());
      pdf.setFont(ARABIC_FONT, "normal").setFontSize(12).setTextColor(...MUTED);
      pdf.text(titleAr, M + titleW + 4, top + 9);
    }
    pdf.setFont("helvetica", "normal").setTextColor(...MUTED);
    pdf.setFontSize(fitFont(TITLE_SUB, cardX - M - 5, 8.4, "line", 6));
    pdf.text(TITLE_SUB, M, top + 15);
    pdf.setFillColor(255, 255, 255).setDrawColor(...D_ORANGE).setLineWidth(0.5);
    pdf.roundedRect(cardX, top, cardW, cardH, 2.4, 2.4, "FD");
    const cellW = cardW / cells.length;
    cells.forEach(([k, v], i) => {
      const cx = cardX + i * cellW;
      if (i > 0) {
        pdf.setDrawColor(...D_LINE).setLineWidth(0.2);
        pdf.line(cx, top + 3.2, cx, top + cardH - 3.2);
      }
      pdf.setFont("helvetica", "bold").setFontSize(6.8).setTextColor(...MUTED);
      pdf.text(String(k).toUpperCase(), cx + cellW / 2, top + 6, { align: "center" });
      const value = String(v ?? "—");
      pdf.setFont("helvetica", "bold").setTextColor(...INK);
      pdf.setFontSize(fitFont(value, cellW - 4, 8, "line", 5.4));
      pdf.text(value, cx + cellW / 2, top + 11.4, { align: "center" });
    });

    y = top + cardH + 4;
  }

  /** Bill To / Ship To as the design's two tinted cards. */
  function drawPartiesBanded(): void {
    const n = m.parties.length;
    const gap = 5;
    const colW = (CW - gap * (n - 1)) / n;
    const top = y;

    /* Measured first, drawn second: every card is as tall as the tallest,
       and the header strip has to be painted before the text that sits on
       it. A card sized from its own content left a quotation whose ship-to
       is one line shorter looking like a mistake. */
    /*
     * ONE CARD READS IN TWO COLUMNS, TWO CARDS READ IN ONE.
     *
     * A purchase order carries a single card across the full 184mm. Set
     * in one column it put the supplier's name, address, GSTIN, contact,
     * email and phone down the left third and left two thirds of the
     * card white — "This is also looking empty", and it was. The address
     * takes the left half and the details the right, which fills the
     * card and takes about 15mm off its height into the bargain.
     *
     * A quotation's two cards are 89.5mm each and splitting those would
     * give a 40mm column that wraps a company name onto four lines, so
     * they keep the single column they were designed with.
     */
    const lone = n === 1;
    const bodyW = lone ? colW * 0.48 : colW;
    const rowsX = (x: number): number => (lone ? x + colW * 0.52 : x + 5);
    const rowsW = lone ? colW * 0.48 : colW;

    const measure = (party: typeof m.parties[number]): number => {
      let py = 12.5;
      pdf.setFont("helvetica", "bold").setFontSize(8.4);
      py += (pdf.splitTextToSize(party.name, bodyW - 9) as string[]).length * 3.6;
      pdf.setFont("helvetica", "normal").setFontSize(6.9);
      for (const line of party.lines) {
        py += (pdf.splitTextToSize(line, bodyW - 9) as string[]).length * 2.9;
      }
      const rowsH = party.rows.filter(([, v]) => v).length * 3.7;
      /* Side by side the card is as tall as the taller column, stacked
         it is as tall as both. */
      return lone ? Math.max(py, 12.5 + rowsH) + 2 : py + 1.5 + rowsH + 1;
    };
    const cardH = Math.max(...m.parties.map(measure), 31);
    need(cardH + 5);

    m.parties.forEach((party, i) => {
      const x = M + i * (colW + gap);
      const warm = i === 0;
      const tint = warm ? D_TINT_WARM : D_TINT_COOL;
      const edge = warm ? D_ORANGE : BRAND;

      pdf.setFillColor(255, 255, 255).setDrawColor(...D_LINE).setLineWidth(0.3);
      pdf.roundedRect(x, top, colW, cardH, 2.4, 2.4, "FD");
      /* Header strip: rounded at the top, square where it meets the body. */
      pdf.setFillColor(...tint);
      pdf.roundedRect(x + 0.2, top + 0.2, colW - 0.4, 9, 2.2, 2.2, "F");
      pdf.rect(x + 0.2, top + 6, colW - 0.4, 3.2, "F");
      /* The coloured spine that tells the two cards apart at a glance. */
      pdf.setFillColor(...edge);
      pdf.rect(x + 0.2, top + 0.2, 1.4, cardH - 0.4, "F");

      pdf.setFont("helvetica", "bold").setFontSize(8).setTextColor(...BRAND);
      pdf.text(party.heading, x + 6, top + 6.2);
      /* BILL TO / SHIP TO in Arabic beside the English, on the same
         baseline. These are the two words a reader looks for first to
         know which address is which, so leaving them English-only made
         the rest of the Arabic look decorative. */
      const headAr = ar(party.heading);
      if (headAr) {
        const headW = pdf.getTextWidth(party.heading);
        pdf.setFont(ARABIC_FONT, "normal").setFontSize(7.6).setTextColor(...MUTED);
        pdf.text(headAr, x + 6 + headW + 3, top + 6.2);
      }

      let py = top + 12.5;
      pdf.setFont("helvetica", "bold").setFontSize(8.4).setTextColor(...INK);
      const nameLines = pdf.splitTextToSize(party.name, bodyW - 9) as string[];
      pdf.text(nameLines, x + 5, py);
      py += nameLines.length * 3.6;

      pdf.setFont("helvetica", "normal").setFontSize(6.9).setTextColor(...MUTED);
      for (const line of party.lines) {
        const wrapped = pdf.splitTextToSize(line, bodyW - 9) as string[];
        pdf.text(wrapped, x + 5, py);
        py += wrapped.length * 2.9;
      }
      py += 2;
      /* The details start level with the name when they have a column of
         their own, rather than following the address down the page. */
      const rx = rowsX(x);
      if (lone) py = top + 12.5;
      /* WHERE THE COLON SITS. A share of the card, CAPPED.
         At 37% of two cards it lands around 33mm, which is where this
         design puts it. On a purchase order, which now carries one card
         across the full width, the same fraction put it at 68mm — the
         label at the left edge, the value a third of the page away, and
         a run of colons down the middle of nothing. The cap is above
         anything the two-card layout produces, so the quotation is
         untouched and only the lone card is pulled back in. */
      const labelW = Math.min(rowsW * 0.37, 34);
      for (const [k, v] of party.rows) {
        if (!v) continue;
        pdf.setFont("helvetica", "normal").setFontSize(6.7).setTextColor(...MUTED);
        pdf.text(String(k), rx, py);
        pdf.text(":", rx + labelW - 5, py);
        pdf.setFont("helvetica", "bold").setFontSize(6.7).setTextColor(...INK);
        const val = String(v);
        pdf.setFontSize(fitFont(val, rowsW - labelW - 4, 6.7, "line", 5));
        pdf.text(val, rx + labelW - 2, py);
        py += 3.7;
      }
    });

    y = top + cardH + 2;

    /* Everything the reference card could not hold — the customer id, the
       sales executive, the enquiry reference, and the reference strip the
       design has no room for (customer PO, payment and delivery terms).
       The design shows none of it; dropping it would quietly lose data the
       model built, and the payment and delivery terms are contractual. So
       it sets as one quiet rule of small type instead of two boxes that
       between them cost 24mm — which is the difference between the terms
       landing on page two and landing on page three. */
    drawAgent();

    const rest: Pair[] = [
      ...m.details.slice(3),
      ...m.references.map((c) => [c.label, c.value] as Pair),
    ]
      /* The agent's own line above says this already, with their number
         and address on it. Twice is once too many on a line this quiet. */
      .filter(([k]) => !(m.agent && (k === "Sales Executive" || k === "Raised By")))
      .filter(([, v]) => v && v !== "—")
      /* The model offers the enquiry reference in both lists, so without
         this the line read "Enquiry Reference: ENQ-1 | Enquiry Reference:
         ENQ-1". Keyed on the value, not the label: the two lists spell the
         same field differently. */
      .filter(([, v], i, all) => all.findIndex(([, w]) => w === v) === i);
    if (rest.length) {
      pdf.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(...MUTED);
      const text = rest.map(([k, v]) => `${k}: ${v}`).join("     |     ");
      const lines = pdf.splitTextToSize(text, CW) as string[];
      pdf.text(lines, M, y + 3);
      y += 1 + lines.length * 3.0;
    }
    y += 2;
  }

  /**
   * "Your contact for this quotation" — the person, their line, their
   * address.
   *
   * ONE LINE, immediately under the party cards, where a reader is already
   * looking for names. A card of its own was the other option and costs
   * about 18mm, which on a busy quotation is the difference between the
   * terms starting on page two and on page three — the same arithmetic
   * that put the reference strip into a rule of small type above.
   *
   * Set a shade stronger than that rule: this is the one line on the page
   * a customer acts on.
   */
  function drawAgent(): void {
    const a = m.agent;
    if (!a) return;
    const who = [a.name, a.designation].filter(Boolean).join(", ");
    const how = [a.phone, a.email].filter(Boolean).join("     |     ");
    if (!how) return;

    pdf.setFont("helvetica", "bold").setFontSize(6.9).setTextColor(...BRAND);
    /* Two spaces, not one: jsPDF does not count a trailing space in the
       width, so a single one put the name hard against the colon. */
    const label = `${a.heading}:  `;
    const labelW = pdf.getTextWidth(label);
    pdf.setFont("helvetica", "bold").setFontSize(6.9).setTextColor(...INK);
    const whoW = pdf.getTextWidth(who);
    pdf.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(...MUTED);
    const sep = "     |     ";
    const howW = pdf.getTextWidth(sep + how);

    /* ONE LINE ONLY IF IT ALL FITS.
       The first cut measured the name, then wrapped the contact details
       into whatever width was left. With a long enough name and job title
       — "Senior Manager — Enterprise Software Licensing" is a real one —
       that remainder was a few millimetres, and jsPDF does not refuse to
       set text in a width that small: it ran the address off the right
       edge of the sheet and broke it mid-word. Measured and looked at,
       which is the only way that showed up. */
    const oneLine = labelW + whoW + howW <= CW;

    pdf.setFont("helvetica", "bold").setFontSize(6.9).setTextColor(...BRAND);
    pdf.text(label, M, y + 3);

    pdf.setFont("helvetica", "bold").setFontSize(6.9).setTextColor(...INK);
    const whoLines = pdf.splitTextToSize(who, CW - labelW) as string[];
    pdf.text(whoLines, M + labelW, y + 3);

    pdf.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(...MUTED);
    let used = whoLines.length;
    if (oneLine) {
      pdf.text(sep + how, M + labelW + whoW, y + 3);
    } else {
      /* Under the name, indented to it, wrapped against the full column. */
      const howLines = pdf.splitTextToSize(how, CW - labelW) as string[];
      pdf.text(howLines, M + labelW, y + 3 + used * 3.0);
      used += howLines.length;
    }
    y += 1.2 + used * 3.0;
  }

  /**
   * The bands at the foot of page one, if page one can still hold them.
   *
   * ONE ROW OF MARKS, not the whole wall. The full card is 38mm and the
   * GeM banner another 13mm; a five-line quotation has about 19mm left
   * under its grand total, so the whole thing could only get here by
   * pushing the total onto page two — which is the trade that was
   * rejected. DOC_PARTNERS_ROW is the same card cut to its first row,
   * 13mm, and fits under every quotation in the sample set.
   *
   * The marks it leaves out are not lost: the full wall and the GeM
   * banner close the document on its last page.
   *
   * Pinned to the foot rather than set directly under the total, so the
   * page reads as a page rather than as a block of artwork that happened
   * to land in the middle of it. Whatever comes next starts on page two,
   * which is where the signature row goes on all but the shortest
   * documents anyway.
   */
  function drawStripsOnFirstPage(): void {
    if (pdf.getNumberOfPages() !== 1) return;
    const h = bandH(DOC_PARTNERS_ROW);
    const top = A4.h - footReserve - h - 1;
    if (top - y < 1) return;
    drawBand(DOC_PARTNERS_ROW, top);

    /*
     * THE PAGE IS NOT NECESSARILY SPENT.
     *
     * The row is pinned to the foot — a partner wall floating in the
     * middle of a sheet reads as something that got left behind — and
     * the cursor used to be dropped to the foot with it, on the
     * assumption that a page with the row on it was full. On a long
     * quotation it is. On a short one it is not: four lines of three
     * words each leave 90mm between the grand total and the logos, and
     * the signature card that should sit under the total went to page
     * two instead. Reported as "in quotation too much empty space".
     *
     * So when a useful amount of page is left above the row, the cursor
     * stays where it is and the floor moves up to the row's top edge
     * instead. What follows — the signature and seal, the HSN summary,
     * a note block — fills the gap and stops short of the logos.
     *
     * 30mm, because the signature card is 25 and a card that only just
     * fits reads as crammed rather than placed.
     */
    if (top - y >= 30) {
      pageFloor = top - 2;
      return;
    }
    y = A4.h - footReserve;
  }

  /** Bank card and the signature-and-stamp card, side by side. */
  /**
   * @param minH       Floor for the row's height, so the card can be squared
   *                   off against a box drawn beside it in the same row.
   * @param scan       False when the square has already been drawn at the
   *                   head of the document — a purchase order's is top
   *                   right beside the reference card, and a second one in
   *                   this row would be the same payload twice.
   */
  function drawBankAndSignBanded({ minH = 0, scan = true } = {}): void {
    const bank = m.money.bankBelow ? m.money.bank : null;
    const gap = 5;
    const leftW = bank ? CW * 0.52 : 0;
    const stamp = m.signature.stamp;
    /* THE SCAN SQUARE COMES DOWN HERE. The supplied design gives the
       masthead over to artwork, so the square's usual home — the top
       right, beside the number — no longer exists, and a document that
       silently stopped carrying it would be the CRM dropping a feature
       to suit a picture.
       This row is where it costs nothing. Beside a quotation's signature
       card the left half of the row is empty; on a proforma, whose bank
       details sit here, the card's own rows leave a column clear on the
       right.
       21mm here rather than the header's 24: at 24 the square was the one
       thing making this row taller than the stamp beside it, and those
       two millimetres were the difference between the partner bands
       fitting on page one and the terms starting on page three. A 21mm
       QR reads off a phone at arm's length. */
    const scanSize = 21;
    const scanBox = scan && m.scan ? scanSize + SCAN_QUIET * 2 : 0;
    /* THE UPI SQUARE, on the bank card, where the money is.
       It is the image the company uploaded, never one drawn here: a QR
       encodes a payee address, and a square this renderer composed itself
       — off by a character — is money arriving somewhere else, with
       nothing on the page looking wrong. See BankAccountForm. */
    const upi = bank?.upiQr || "";
    const upiSize = upi ? 28 : 0;
    const h = Math.max(
      bank ? 15 + bank.rows.length * 4.6 : 0,
      stamp ? 21 : 19,
      scanBox,
      upi ? upiSize + 16 : 0,
      minH,
    );

    need(h + 5);
    const top = y;
    const rightW = bank ? CW - leftW - gap : CW * 0.5;
    const rightX = M + CW - rightW;

    if (bank) {
      pdf.setFillColor(...D_TINT_COOL).setDrawColor(...D_LINE).setLineWidth(0.3);
      pdf.roundedRect(M, top, leftW, h, 2.4, 2.4, "FD");
      pdf.setFillColor(...BRAND);
      pdf.roundedRect(M + 0.2, top + 0.2, leftW - 0.4, 9, 2.2, 2.2, "F");
      pdf.rect(M + 0.2, top + 6, leftW - 0.4, 3.2, "F");
      pdf.setFont("helvetica", "bold").setFontSize(8.6).setTextColor(255, 255, 255);
      pdf.text(bank.heading, M + 5, top + 6.4);
      let by = top + 14.5;
      for (const [k, v] of bank.rows) {
        if (!v) continue;
        pdf.setFont("helvetica", "normal").setFontSize(7.2).setTextColor(...MUTED);
        pdf.text(String(k), M + 5, by);
        pdf.text(":", M + leftW * 0.36, by);
        pdf.setFont("helvetica", "bold").setFontSize(7.2).setTextColor(...INK);
        const val = String(v);
        pdf.setFontSize(fitFont(val, leftW - leftW * 0.36 - 8 - scanBox - upiSize, 7.2, "line", 5));
        pdf.text(val, M + leftW * 0.36 + 3, by);
        by += 4.6;
      }
      if (upi) {
        const qx = M + leftW - upiSize - 4;
        const qy = top + 12.5;
        /* On white: a UPI square read off a tinted card is a scan that
           sometimes works, which is worse than one that never does. */
        pdf.setFillColor(255, 255, 255);
        pdf.rect(qx - 1.5, qy - 1.5, upiSize + 3, upiSize + 3, "F");
        pdf.addImage(upi, "PNG", qx, qy, upiSize, upiSize, undefined, "FAST");
        pdf.setFont("helvetica", "bold").setFontSize(6.2).setTextColor(...BRAND);
        pdf.text("SCAN TO PAY", qx + upiSize / 2, qy + upiSize + 3.4, { align: "center" });
      }
    }

    pdf.setFillColor(255, 255, 255).setDrawColor(...D_LINE).setLineWidth(0.3);
    pdf.roundedRect(rightX, top, rightW, h, 2.4, 2.4, "FD");
    /* Where the signature's own text starts: past the scan square when that
       has come inside the card. */
    const signX = rightX;
    const signW = rightX + rightW - signX;
    /* h - 3, not h - 7: the card is tight enough now that a seal
       inset on both edges came out at 14mm, which is a sticker, not a
       company stamp. A millimetre and a half of air is all it needs. */
    const sealBox = stamp ? fitBox(stamp, Math.min(27, signW * 0.38), h - 3) : null;
    /* MEASURED AGAINST THE SEAL, not at a fixed fraction of the card. With
       the scan square inside the card the signature column is 61mm, and
       62% of that still ran the company's own name under the seal. */
    pdf.setFont("helvetica", "bold").setFontSize(8.2).setTextColor(...INK);
    pdf.text(
      pdf.splitTextToSize(m.signature.forLine, signW - (sealBox ? sealBox.w + 6 : 0) - 10) as string[],
      signX + 5, top + 6,
    );
    if (sealBox) {
      pdf.addImage(stamp!.src, "PNG", signX + signW - sealBox.w - 5, top + 1.5, sealBox.w, sealBox.h, undefined, "FAST");
    }
    /* ── THE AUTHORISATION, on an approved purchase order ──
       A supplier holding this has no way to see the CRM. Without the
       approver's name, the date and a reference they can quote on the
       phone, "approved" is a colour on a screen in an office they have
       never been in — which is not a control anybody outside it can
       rely on. It goes inside the signature card, in the room the scan
       square left when that moved up to the head of the page. */
    if (m.approval.stamp && h >= 30) {
      const ax = signX + 5;
      pdf.setFont("helvetica", "bold").setFontSize(6.2).setTextColor(...BRAND);
      pdf.text("AUTHORISATION", ax, top + 16);
      pdf.setFont("helvetica", "bold").setFontSize(7).setTextColor(...INK);
      pdf.text(
        pdf.splitTextToSize(m.approval.stamp.by, signW - 12) as string[],
        ax, top + 20.5,
      );
      pdf.setFont("helvetica", "normal").setFontSize(6.4).setTextColor(...MUTED);
      pdf.text(m.approval.stamp.when, ax, top + 24.5);
    }

    const lineY = top + h - 9;
    rule(lineY, signX + 5, signX + signW * 0.56, BORDER, 0.3);
    pdf.setFont("helvetica", "bold").setFontSize(7.4).setTextColor(...INK);
    pdf.text(m.signature.signatoryName || "Authorised Signatory", signX + 5, lineY + 4.4);
    if (m.signature.signatoryName && m.signature.signatoryDesignation) {
      pdf.setFont("helvetica", "normal").setFontSize(6.4).setTextColor(...MUTED);
      pdf.text(m.signature.signatoryDesignation, signX + 5, lineY + 7.6);
    }

    /* After the cards, not before: the bank card is a filled rounded
       rectangle and it painted straight over the square. */
    if (scan && m.scan) {
      const sx = bank ? M + leftW - scanBox - 4 : M + 2;
      paintScanSquare(m.scan.payload, sx, top + (h - scanBox) / 2, scanSize);
    }

    y = top + h + 3;
  }

  /**
   * The partner block and the GeM strip, as supplied.
   *
   * THE GeM STRIP IS NOT A PARTNER BADGE, and it is the one mark here
   * that does not travel with the group. The others say a vendor
   * authorised TechZoid to resell; GeM says the Indian government
   * admitted it to the Government e-Marketplace, which is a register of
   * suppliers to Indian public buyers. An Ajman free-zone company
   * cannot hold that registration, and a UAE customer has no use for
   * it, so it stays on the Indian document only.
   */
  function drawStripsBanded({ atFoot = false } = {}): void {
    const gem = ARTWORK_BANDS ? bandH(DOC_GEM) : 0;
    const h = bandH(DOC_PARTNERS) + gem;
    /* FULL WIDTH, ALWAYS. An earlier cut shrank these to whatever room
       was left so the document would not grow a page — and a partner wall
       set at half size in the middle of the sheet reads as a mistake,
       which is exactly what it looked like.
       So they keep their width and take the top of the next page when
       this one is full. That page is the terms page: drawTermsPage starts
       below them instead of opening a third sheet, so the terms still
       begin on page two either way. */
    if (roomLeft() < h + 1) {
      pdf.addPage();
      y = M;
    }
    /* AT THE FOOT, not wherever the text above happened to stop. These
       close the document, and a partner wall floating in the middle of a
       half-empty last page reads as something that got left behind. Never
       above the content already there, which is what the max is for. */
    const top = atFoot ? Math.max(y, A4.h - footReserve - h - 2) : y;
    drawBand(DOC_PARTNERS, top);
    if (gem) drawBand(DOC_GEM, top + bandH(DOC_PARTNERS));
    y = top + h + 4;
  }

  /**
   * WHERE TO INVOICE AND WHERE TO DELIVER, at the foot of a purchase
   * order.
   *
   * Two plain bordered blocks side by side, the way the trade prints
   * them — a heading, the address, then the registration a supplier
   * actually needs off it. Not the tinted cards used at the top: those
   * announce the parties to a document, and these are reference matter
   * a supplier's accounts department comes looking for after they have
   * read the order.
   *
   * Drawn before the terms and the signature, so they sit with the rest
   * of the closing matter rather than stranded under the item table.
   */
  function footerAddressesHeight(x0: number, totalW: number): number {
    if (!m.footerAddresses.length) return 0;
    const gap = 5;
    const n = m.footerAddresses.length;
    const colW = (totalW - gap * (n - 1)) / n;
    const measure = (party: typeof m.footerAddresses[number]): number => {
      let h = 10;
      pdf.setFont("helvetica", "bold").setFontSize(7.6);
      h += (pdf.splitTextToSize(party.name, colW - 8) as string[]).length * 3.4;
      pdf.setFont("helvetica", "normal").setFontSize(6.8);
      for (const line of party.lines) {
        h += (pdf.splitTextToSize(line, colW - 8) as string[]).length * 2.9;
      }
      return h + party.rows.filter(([, v]) => v).length * 3.4 + 3;
    };
    void x0;
    return Math.max(...m.footerAddresses.map(measure), 26);
  }

  /** Draws the boxes at (x0, top) across totalW and returns the y below them. */
  function drawFooterAddressesAt(x0: number, totalW: number, top: number): number {
    if (!m.footerAddresses.length) return top;

    const gap = 5;
    const n = m.footerAddresses.length;
    const colW = (totalW - gap * (n - 1)) / n;
    /* The label column is a third of the box, capped: at a full 184mm the
       colon landed 60mm in and the values drifted away from the words they
       belong to. */
    const keyW = Math.min(colW * 0.3, 24);

    const boxH = footerAddressesHeight(x0, totalW);

    m.footerAddresses.forEach((party, i) => {
      const x = x0 + i * (colW + gap);
      pdf.setDrawColor(...BORDER).setLineWidth(0.25);
      pdf.rect(x, top, colW, boxH, "S");

      pdf.setFont("helvetica", "bold").setFontSize(7).setTextColor(...BRAND);
      pdf.text(`${party.heading} :`, x + 3, top + 4.6);

      let py = top + 9.6;
      pdf.setFont("helvetica", "bold").setFontSize(7.6).setTextColor(...INK);
      const nameLines = pdf.splitTextToSize(party.name, colW - 8) as string[];
      pdf.text(nameLines, x + 3, py);
      py += nameLines.length * 3.4;

      pdf.setFont("helvetica", "normal").setFontSize(6.8).setTextColor(...MUTED);
      for (const line of party.lines) {
        const wrapped = pdf.splitTextToSize(line, colW - 8) as string[];
        pdf.text(wrapped, x + 3, py);
        py += wrapped.length * 2.9;
      }

      py += 1;
      for (const [k, v] of party.rows) {
        if (!v) continue;
        pdf.setFont("helvetica", "normal").setFontSize(6.6).setTextColor(...MUTED);
        pdf.text(`${k} :`, x + 3, py);
        pdf.setFont("helvetica", "bold").setFontSize(6.6).setTextColor(...INK);
        const val = String(v);
        pdf.setFontSize(fitFont(val, colW - keyW - 6, 6.6, "line", 5));
        pdf.text(val, x + 3 + keyW, py);
        py += 3.4;
      }
    });

    return top + boxH;
  }

  /* ─────────────────── approval: the watermark ───────────────────
   *
   * A purchase order is the company promising to pay somebody, and only
   * an Admin may authorise one. An unapproved one still has to be
   * readable — the Admin being asked has to read what they are
   * approving, and whoever prepared it has to check their own work — so
   * this is a wash across the page, not a redaction.
   *
   * THE WORDING IS NOT DECORATION. A supplier who receives one of these
   * must be able to see at a glance that it is not an instruction to
   * supply anything, because the alternative is goods despatched against
   * an order nobody authorised. It is drawn LAST, over everything, so no
   * later block can cover it.
   *
   * What makes it trustworthy is where it comes from: the row's
   * `approval_state`, which `authenticated` holds no privilege to write.
   * A browser cannot talk this off the page by editing the document.
   */
  function drawApprovalWatermark(): void {
    const word = m.approval.watermark;
    if (!word) return;

    pdf.saveGraphicsState();
    /* Light enough to read the order through, dark enough to see across
       a desk. At 0.08 it vanished on a laser printer; at 0.2 the item
       table underneath stopped being legible. */
    pdf.setGState(new (pdf as unknown as { GState: new (o: object) => object }).GState({ opacity: 0.13 }));
    pdf.setFont("helvetica", "bold").setTextColor(200, 32, 32);
    /* MEASURED ALONG THE DIAGONAL, not across the page. The text is set
       at 32 degrees, so a word that fits 184mm of column overruns both
       edges once it is turned — "AWAITING APPROVAL" ran off the paper at
       both ends. 184 / cos(32) is the length of the line it is actually
       drawn on, and a little is kept back so it does not touch the trim. */
    pdf.setFontSize(fitFont(word, (CW / Math.cos((32 * Math.PI) / 180)) - 20, 64, "line", 18));
    pdf.text(word, A4.w / 2, A4.h / 2 + 10, { align: "center", angle: 32 });
    pdf.restoreGraphicsState();

    /* And in plain type at the head of the page, where it is read rather
       than glanced at. The wash says "something is wrong with this
       document"; this line says what, in a sentence somebody can act on. */
    pdf.setFont("helvetica", "bold").setFontSize(7).setTextColor(200, 32, 32);
    pdf.text(
      `${word} — this purchase order has not been authorised and must not be acted upon.`,
      A4.w / 2, A4.h - FOOT_BAND_H - (BANDED ? 9.5 : 14), { align: "center" },
    );
  }

  /* ───────────────────────── compose ───────────────────────── */
  if (BANDED) {
    drawHeaderBanded();
    drawPartiesBanded();
    drawItems();
    drawMoneyBlock();
    /* THE BANDS COME AFTER THE MONEY, NEVER BEFORE IT.
       They were drawn here first, above the items — and 51mm of artwork at
       the top of page one pushed the grand total onto page two on any
       quotation of a normal size. "Grand total should stay on first page",
       and that outranks a credential: it is the number the customer is
       looking for.
       So they take the foot of page one only when the total has already
       had its room, and otherwise appear just the once, at the end. */
    /* NOT ON A PURCHASE ORDER. The partner wall and the GeM banner are
       sales credentials aimed at a customer; the reader of a purchase order
       is our supplier, who does not need to be sold to — and 60mm of
       artwork is the difference between an order a supplier works from on
       one page and one spread over three. */
    /* The one-row cut of the same wall. See the note on the other call
       site: the vendor authorisations are the group's. */
    if (BANDED && !m.isPurchaseOrder) drawStripsOnFirstPage();
    drawHsnSummary();
    drawNoteBlocks();
    /* ON A PURCHASE ORDER the acknowledgement box and the signature card
       share one row. Stacked, the two of them ran 70mm past the end of a
       sheet that was otherwise finished, and put a box asking for four
       blank lines alone on page two. The scan square moves inside the
       signature card to make room for the box at the left margin. */
    if (m.isPurchaseOrder && m.signature.acceptance) {
      const rowTop = y;
      drawBankAndSignBanded({ minH: acceptanceHeight(), scan: false });
      const rowBottom = y;
      y = rowTop;
      drawSignature({ signatureBlock: false, width: CW * 0.47 });
      y = Math.max(y, rowBottom);
    } else {
      drawBankAndSignBanded();
      /* ONLY the acceptance box — the signature and the seal went out beside
         the bank card above, and asking for them twice is what this argument
         exists to stop. */
      if (m.signature.acceptance) drawSignature({ signatureBlock: false });
    }
  } else {
    drawHeaderPlain();
    drawPartiesPlain();
    drawReferences();
    /* Every tenant gets it, not only the one with the supplied design. */
    drawAgent();
    drawItems();
    drawMoneyBlock();
    drawHsnSummary();
    drawBankDetails();
    drawNoteBlocks();
    drawStrips();
    drawSignature();
  }
  /* Under the signature, where there is room on every kind of document.
     Above it would mean finding a gap that the acceptance box, the bank
     details or a long address might already have taken. */
  /* LAST, and on a page of its own. */
  drawTermsPage();
  /* AFTER the terms, at the foot of the last page. They used to sit above
     them, which put a partner wall and a GeM banner between the quotation
     and its own conditions. Asked for: these close the document. */
  /* ── THE VENDOR BADGES ARE THE GROUP'S, AND TRAVEL WITH IT ────────
  
     Microsoft Solutions Partner, Adobe Certified Reseller, Autodesk
     Authorized Reseller and the rest were held back from the UAE
     document until somebody who knows could say whether they extend to
     TECHZOID TECHNOLOGIES - F.Z.E, because a partner badge printed for
     a company that was never granted it misrepresents the seller to the
     customer and to the vendor. Confirmed: the authorisations are held
     at group level, so they print on both companies' documents.
  
     The GeM strip is the exception and is handled inside the function:
     it is a government supplier registration, not a vendor
     authorisation, and only the Indian company holds it. */
  if (BANDED && !m.isPurchaseOrder) drawStripsBanded({ atFoot: true });

  /* Closing line and page numbers, stamped on every page inside the band
     measured above — so they cannot collide with content, or with each
     other. The closing is centred within ITS OWN column, which stops short
     of the page number rather than spanning the full page. */
  const pages = pdf.getNumberOfPages();
  const closingCx = M + closingW / 2;
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    if (TYPE_BANDS) drawFooterTypeset(A4.h - FOOT_BAND_H);
    else if (BANDED) drawBand(DOC_FOOTER, A4.h - FOOT_BAND_H);
    else rule(footRule);
    pdf.setFont("helvetica", "normal").setFontSize(FOOT_SIZE).setTextColor(...MUTED);
    footLines.forEach((line, li) => {
      pdf.text(line, closingCx, footTop + li * FOOT_LINE, { align: "center" });
    });
    /* On the last line, so a wrapped closing does not leave it floating
       alone at the top of the band. */
    pdf.text(`Page ${i} of ${pages}`, A4.w - M, footBase, { align: "right" });
    drawApprovalWatermark();
  }

  return pdf;
}

/** Filename v1 produced, kept identical so saved documents match. */
export function documentFilename(m: DocumentModel): string {
  /* The kind first, then the customer-facing number — "Quotation-TZ-QT-...".
     Sorting a folder of these groups them by kind, which is how anyone
     receiving several of them wants them grouped. It carries the number the
     customer can quote back, never an internal id.

     Slashes and the rest are replaced because a document number contains
     them and a filename cannot. */
  const kind = m.isPurchaseOrder ? "Purchase-Order"
    : m.isInvoice ? "Tax-Invoice"
    : m.isProforma ? "Proforma-Invoice"
    : "Quotation";
  return `${kind}-${m.number.replace(/[\\/:*?"<>|\s]/g, "-")}.pdf`;
}
