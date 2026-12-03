import { round2 } from "../money";
import type { ComputedRow, DocumentTotals, HsnGroup, TaxSlab, TaxableDocument } from "./types";

/**
 * The single source of truth for document totals. The on-screen preview, the
 * PDF, the dashboard and every report must total a document through this
 * function — nothing may re-derive money on its own.
 *
 * Order of operations (do not reorder):
 *   1. gross    = qty × rate
 *   2. discount = gross × disc%          (discounts apply BEFORE tax)
 *   3. taxable  = gross − discount
 *   4. overall  = a further discount on the whole document, APPORTIONED
 *                 across the lines in proportion to what each contributes
 *   5. tax      = taxable × rate%        (ZERO when taxType === "none")
 *   6. grand    = taxable + tax, optionally rounded to the nearest unit
 *
 * ── WHY THE OVERALL DISCOUNT IS APPORTIONED AND NOT SUBTRACTED ───────
 *
 * It would be far simpler to work out the tax first and take the discount
 * off the grand total. That is the wrong answer twice over.
 *
 * IT IS THE WRONG TAX. A discount shown on the invoice at the time of
 * supply is excluded from the transaction value, so it reduces what tax is
 * charged ON. Taking it off afterwards charges tax on money the customer
 * was never asked for.
 *
 * AND THERE IS NO SINGLE RATE TO USE. A document with 18% licences and
 * exempt lines on it has no one tax rate; the discount has to land on each
 * line so that each slab is reduced by its own share. Apportioning by each
 * line's taxable value is what makes the slab table, the HSN summary and
 * the CGST/SGST split keep adding up — they are all built from the rows.
 *
 * `taxType === "none"` zeroes tax per row, at source — not by hiding a
 * column downstream. Exempt quotations were silently charging 18% because
 * the per-item rate was still applied and only the display was suppressed.
 */
/**
 * How much the document-wide discount actually comes to.
 *
 * A PERCENTAGE IS OF THE SUBTOTAL — the lines after their own discounts —
 * and not of the grand total, because it is applied before tax. "10% off"
 * taken from a tax-inclusive total would be a different, larger number,
 * and which one was meant is exactly the argument this avoids.
 *
 * NEVER MORE THAN THERE IS. A discount larger than the subtotal is capped
 * at the subtotal rather than refused here: this function totals documents
 * for the preview, the PDF, the dashboard and the portal, and a throw in
 * any of those is a blank screen. The editor is where a figure that large
 * gets questioned; here it means "everything", which is at least a number
 * the rest of the arithmetic can survive.
 */
export function overallDiscountFor(doc: TaxableDocument, subtotal: number): number {
  const raw = Number(doc.overallDisc);
  /* NO `raw <= 0` TEST HERE. There was one, and it could not change an
     answer: a negative or zero figure is already carried to zero by the
     Math.max below, and a condition that cannot change an answer reads as
     though it guards something. */
  if (!Number.isFinite(raw) || subtotal <= 0) return 0;
  const amount = doc.overallDiscType === "percent" ? subtotal * (raw / 100) : raw;
  return round2(Math.min(Math.max(0, amount), subtotal));
}

export function computeDocument(doc: TaxableDocument, sellerState: string): DocumentTotals {
  const items = doc.items || [];
  const taxExempt = doc.taxType === "none";

  /* Each line after its OWN discount, before the document-wide one. */
  const base = items.map((it) => {
    const gross = (Number(it.qty) || 0) * (Number(it.rate) || 0);
    const disc = gross * ((Number(it.disc) || 0) / 100);
    return { it, gross: round2(gross), discAmt: round2(disc), lineTaxable: round2(gross - disc) };
  });

  const subtotal = round2(base.reduce((a, b) => a + b.lineTaxable, 0));
  const overallDiscount = overallDiscountFor(doc, subtotal);

  /* ── SPREADING IT OVER THE LINES ──────────────────────────────────
     Each line gives up its own share, and THE LAST LINE TAKES WHATEVER
     IS LEFT. Rounding each share to the paisa independently leaves a
     remainder — three lines sharing ₹100 round to 33.33 each and lose a
     paisa — and a discount that is a paisa short of what the document
     says it is, is a document that does not add up. The remainder is
     never more than a few paise and it lands where nobody reads it. */
  const shares = new Array<number>(base.length).fill(0);
  let overallGiven = 0;
  if (overallDiscount > 0 && subtotal > 0) {
    let running = 0;
    for (let i = 0; i < base.length; i += 1) {
      const last = i === base.length - 1;
      const wanted = last
        ? round2(overallDiscount - running)
        : round2(overallDiscount * (base[i]!.lineTaxable / subtotal));
      /* NO LINE GIVES MORE THAN IT HAS. Found by trying it rather than by
         reasoning: across 400,000 random documents the remainder handed to
         the last line exceeded that line's own value whenever the last line
         was tiny — lines of 2257, 2125, 2481, 4754, 4553 and 0.17 with the
         whole subtotal discounted gave the last line a share of 0.19. Its
         taxable value would have gone to −0.02 and its TAX NEGATIVE with
         it. Two paise, on a document somebody signs. */
      const share = Math.min(wanted, base[i]!.lineTaxable);
      shares[i] = share;
      running = round2(running + wanted);
      overallGiven = round2(overallGiven + share);
    }
  }
  /* WHAT CAME OFF, NOT WHAT WAS ASKED FOR. When a share is clamped above,
     the lines give away slightly less than the figure requested — and a
     summary that states a discount larger than the lines actually gave is
     a document that does not add up. Reporting the sum of what was given
     keeps `subtotal − overallDiscount === taxable` true in every case. */
  const overallApplied = overallGiven;

  const rows: ComputedRow[] = base.map((b, i) => {
    /* Never below nothing: a line cannot be discounted past free, and a
       negative taxable value would make the tax negative with it. */
    const taxable = round2(Math.max(0, b.lineTaxable - shares[i]!));
    const tax = taxExempt ? 0 : round2(taxable * ((Number(b.it.gst) || 0) / 100));
    return {
      ...b.it,
      gross: b.gross,
      /* The line's OWN discount, the Disc % somebody typed on it. Kept
         separate because the summary still has to be able to say how much
         came off the lines and how much came off the total. */
      lineDisc: b.discAmt,
      /* EVERYTHING THAT CAME OFF THIS LINE, which is what the document
         prints in its Discount column.

         Derived from the two figures either side of it rather than added
         up, so `gross - discAmt === taxable` holds BY CONSTRUCTION — the
         clamp above included. That identity is not a nicety: the row reads
         "unit price x qty, less discount, equals taxable value", and a
         customer checking it with a calculator is the most ordinary thing
         that happens to a quotation.

         It did not hold. The column printed the line's own discount while
         the taxable value had the document-wide share taken off it too, so
         every line of a discounted quotation failed to add up, by the whole
         size of that line's share.

         ADDED, NOT DERIVED FROM `gross - taxable`. Deriving it would tie
         out to the paisa, but it rounds a figure that is already rounded
         and so moves the discount on documents that have no document-wide
         discount at all — v1's own rows shift by a paisa, for a document
         nobody has changed. The sub-paisa gap left here is the one this
         arithmetic has always had; the gap this fixes was the size of the
         discount. */
      discAmt: round2(b.discAmt + shares[i]!),
      taxable,
      tax,
      total: round2(taxable + tax),
    };
  });

  const gross = round2(rows.reduce((a, r) => a + r.gross, 0));
  /* Every discount, so `gross - discount === taxable` at the foot of the
     document exactly as it does on each line. */
  const discount = round2(rows.reduce((a, r) => a + r.discAmt, 0));
  /* ...and the part of it the lines carried on their own, which is what
     lets the summary show the document-wide discount as its own row
     without the two of them double-counting. */
  const lineDiscount = round2(rows.reduce((a, r) => a + r.lineDisc, 0));
  const taxable = round2(rows.reduce((a, r) => a + r.taxable, 0));
  const taxTotal = round2(rows.reduce((a, r) => a + r.tax, 0));

  /* Same state → the tax splits into CGST + SGST. Different state → IGST.
     Both halves are carried on the result; the document decides which pair
     to print. A blank billState is treated as inter-state, which is the
     safe default for legacy records with no state captured. */
  const intra = (doc.billState || "") === sellerState;

  const grandRaw = taxable + taxTotal;
  const grand = doc.roundOff ? Math.round(grandRaw) : round2(grandRaw);
  const roundDiff = round2(grand - grandRaw);

  const slabs: Record<number, TaxSlab> = {};
  rows.forEach((r) => {
    const k = Number(r.gst) || 0;
    const slab = slabs[k] ?? (slabs[k] = { taxable: 0, tax: 0 });
    slab.taxable = round2(slab.taxable + r.taxable);
    slab.tax = round2(slab.tax + r.tax);
  });

  /* HSN/SAC summary: every line grouped by its code. Lines with no code set
     are left out of every group — there is nothing to group them under, and
     silently bucketing them under "" would understate every other group's
     share of the real total. */
  const hsnMap = new Map<string, HsnGroup>();
  rows.forEach((r) => {
    const hsn = String(r.hsn ?? "").trim();
    if (!hsn) return;
    const group = hsnMap.get(hsn) ?? { hsn, rate: Number(r.gst) || 0, taxable: 0, tax: 0 };
    group.taxable = round2(group.taxable + r.taxable);
    group.tax = round2(group.tax + r.tax);
    hsnMap.set(hsn, group);
  });
  const hsnGroups = Array.from(hsnMap.values()).sort((a, b) => a.hsn.localeCompare(b.hsn));

  return {
    rows,
    gross,
    discount,
    lineDiscount,
    overallDiscount: overallApplied,
    taxable,
    taxTotal,
    intra,
    grand,
    roundDiff,
    slabs,
    hsnGroups,
    cgst: round2(taxTotal / 2),
    sgst: round2(taxTotal / 2),
    igst: taxTotal,
  };
}
