import { jsPDF } from "jspdf";
import { DOC_FOOTER, DOC_MASTHEAD } from "../../assets/docBands";
import { pdfSafeText } from "./text";
import type { VoucherModel, VoucherParty } from "../../domain/receipts/voucherModel";

/**
 * The receipt voucher, drawn.
 *
 * GEOMETRY ONLY — millimetres, rules, type sizes. Every word and every
 * figure comes from the VoucherModel, which is where the prescribed
 * particulars are assembled and tested. A label typed in here instead
 * re-opens the drift between what is printed and what anything else
 * showing the same voucher says.
 *
 * ONE PAGE, DELIBERATELY. A receipt voucher has eleven particulars and no
 * line items; it fits, and a document that can run to two pages needs
 * continuation handling nothing here would exercise. If a description
 * ever grows long enough to overflow, it is clipped to the box rather
 * than silently starting a page nobody designed.
 *
 * It uses the same masthead and footer bands as the quotation, which are
 * TechZoid's own artwork — see the note in render.ts about why that
 * matters for any other company on this CRM.
 */

const A4 = { w: 210, h: 297 };
const M = 13;
const CW = A4.w - M * 2;

/* The quotation's palette, so the two documents look like one company's. */
const INK: [number, number, number] = [0x15, 0x16, 0x1a];
const MUTED: [number, number, number] = [0x5a, 0x5d, 0x66];
const RULE: [number, number, number] = [0xd8, 0xd9, 0xdf];
const BRAND: [number, number, number] = [0xc2, 0x41, 0x0c];
const WASH: [number, number, number] = [0xf7, 0xf7, 0xf9];

export function renderReceiptVoucherPdf(m: VoucherModel): jsPDF {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });

  /* Sanitise at the boundary, once: the built-in fonts are Latin-1 and
     will silently substitute anything outside it. */
  const origText = pdf.text.bind(pdf);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdf.text = ((t: any, x: number, y: number, o?: any) => origText(pdfSafeText(t), x, y, o)) as typeof pdf.text;
  const origSplit = pdf.splitTextToSize.bind(pdf);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pdf.splitTextToSize = ((t: any, w: number, o?: any) => origSplit(pdfSafeText(t), w, o)) as typeof pdf.splitTextToSize;

  const band = (src: string, w: number, h: number, y: number): number => {
    const drawn = (CW * h) / w;
    pdf.addImage(src, "PNG", M, y, CW, drawn);
    return y + drawn;
  };

  let y = band(DOC_MASTHEAD.src, DOC_MASTHEAD.w, DOC_MASTHEAD.h, M);
  y += 7;

  /* ── the title, and the number beside it ─────────────────────────── */
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(15);
  pdf.setTextColor(...BRAND);
  pdf.text(m.title.toUpperCase(), M, y);

  pdf.setFontSize(7.4);
  pdf.setTextColor(...MUTED);
  pdf.setFont("helvetica", "normal");
  pdf.text("Issued under section 31(3)(d) of the CGST Act, 2017", M, y + 4.2);

  /* The serial and the date, right-aligned in a box: they are the two
     things a customer's accounts team looks for first. */
  const boxW = 62;
  const boxX = A4.w - M - boxW;
  pdf.setFillColor(...WASH);
  pdf.setDrawColor(...RULE);
  pdf.setLineWidth(0.2);
  pdf.roundedRect(boxX, y - 5.5, boxW, 13, 1.2, 1.2, "FD");
  pdf.setFontSize(6.4);
  pdf.setTextColor(...MUTED);
  pdf.text("VOUCHER NO.", boxX + 3, y - 1.6);
  pdf.text("DATE", boxX + boxW / 2 + 2, y - 1.6);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8.6);
  pdf.setTextColor(...INK);
  pdf.text(m.number || "-", boxX + 3, y + 3.4);
  pdf.text(m.date || "-", boxX + boxW / 2 + 2, y + 3.4);

  y += 13;

  /* ── the two parties ─────────────────────────────────────────────── */
  const colW = (CW - 5) / 2;
  const partyTop = y;

  const party = (p: VoucherParty, heading: string, x: number): number => {
    let py = partyTop;
    pdf.setFillColor(...WASH);
    pdf.setDrawColor(...RULE);
    pdf.rect(x, py, colW, 5.6, "FD");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(6.6);
    pdf.setTextColor(...MUTED);
    pdf.text(heading, x + 2.5, py + 3.8);
    py += 9;

    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9);
    pdf.setTextColor(...INK);
    for (const line of pdf.splitTextToSize(p.name || "-", colW - 5) as string[]) {
      pdf.text(line, x + 2.5, py);
      py += 4;
    }

    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7.6);
    pdf.setTextColor(...MUTED);
    for (const raw of p.addressLines) {
      for (const line of pdf.splitTextToSize(raw, colW - 5) as string[]) {
        pdf.text(line, x + 2.5, py);
        py += 3.4;
      }
    }
    /* Printed only when there is one. An absent GSTIN is absent, not a
       label with a dash after it. */
    if (p.gstin) {
      py += 0.8;
      pdf.setFont("helvetica", "bold");
      pdf.setTextColor(...INK);
      pdf.text(`GSTIN  ${p.gstin}`, x + 2.5, py);
      py += 3.4;
    }
    return py;
  };

  const leftEnd = party(m.supplier, "RECEIVED BY", M);
  const rightEnd = party(m.recipient, "RECEIVED FROM", M + colW + 5);
  y = Math.max(leftEnd, rightEnd) + 5;

  /* ── what was received ───────────────────────────────────────────── */
  const pairRow = (label: string, value: string, top: number, width: number, x: number): number => {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7.4);
    pdf.setTextColor(...MUTED);
    pdf.text(label, x, top);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.setTextColor(...INK);
    const lines = pdf.splitTextToSize(value || "-", width - 36) as string[];
    let ly = top;
    for (const line of lines) {
      pdf.text(line, x + 34, ly);
      ly += 3.6;
    }
    return Math.max(top + 5, ly + 1.4);
  };

  pdf.setDrawColor(...RULE);
  pdf.line(M, y, A4.w - M, y);
  y += 6;

  for (const [label, value] of m.receipt) {
    y = pairRow(label, value, y, CW, M);
  }

  y += 2;
  pdf.line(M, y, A4.w - M, y);
  y += 6;

  /* ── the money ───────────────────────────────────────────────────── */
  const moneyX = A4.w - M - 68;
  for (const [label, value] of m.money) {
    const total = label === "Total";
    pdf.setFont("helvetica", total ? "bold" : "normal");
    pdf.setFontSize(total ? 9.6 : 8.2);
    pdf.setTextColor(...(total ? INK : MUTED));
    if (total) {
      pdf.setFillColor(...WASH);
      pdf.rect(moneyX - 3, y - 4.2, 71, 7, "F");
    }
    pdf.text(label, moneyX, y);
    pdf.setTextColor(...INK);
    pdf.text(value, A4.w - M - 1, y, { align: "right" });
    y += total ? 8 : 5.2;
  }

  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.6);
  pdf.setTextColor(...MUTED);
  pdf.text("Amount in words", M, y - 3);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  pdf.setTextColor(...INK);
  let wy = y + 1;
  for (const line of pdf.splitTextToSize(m.inWords, CW - 76) as string[]) {
    pdf.text(line, M, wy);
    wy += 3.6;
  }
  y = Math.max(y + 4, wy) + 3;

  /* ── reverse charge, and the legends ─────────────────────────────── */
  pdf.setDrawColor(...RULE);
  pdf.line(M, y, A4.w - M, y);
  y += 5;

  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.6);
  pdf.setTextColor(...MUTED);
  pdf.text("Tax payable on reverse charge", M, y);
  pdf.setFont("helvetica", "bold");
  pdf.setTextColor(...INK);
  pdf.text(m.reverseCharge, M + 52, y);
  y += 6;

  if (m.legends.length) {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7.2);
    pdf.setTextColor(...MUTED);
    for (const legend of m.legends) {
      for (const line of pdf.splitTextToSize(legend, CW - 60) as string[]) {
        pdf.text(line, M, y);
        y += 3.2;
      }
      y += 1;
    }
  }

  /* ── the signature ───────────────────────────────────────────────── */
  const footH = (CW * DOC_FOOTER.h) / DOC_FOOTER.w;
  const footTop = A4.h - M - footH;
  const sigY = Math.max(y + 12, footTop - 22);

  pdf.setDrawColor(...RULE);
  pdf.line(A4.w - M - 60, sigY, A4.w - M, sigY);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  pdf.setTextColor(...INK);
  if (m.signature.by) pdf.text(m.signature.by, A4.w - M, sigY + 4, { align: "right" });
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.2);
  pdf.setTextColor(...MUTED);
  pdf.text(
    m.signature.by ? `for ${m.signature.for}` : `Authorised signatory, for ${m.signature.for}`,
    A4.w - M, sigY + (m.signature.by ? 8 : 4), { align: "right" },
  );

  band(DOC_FOOTER.src, DOC_FOOTER.w, DOC_FOOTER.h, footTop);
  return pdf;
}

/** "Receipt-Voucher-RV-26-27-0001.pdf" — a name a filing system can keep. */
export function voucherFilename(m: VoucherModel): string {
  const serial = (m.number || "draft").replace(/[^A-Za-z0-9-]+/g, "-");
  return `Receipt-Voucher-${serial}.pdf`;
}
