import type { PurchaseBill } from "./purchaseBill";

/**
 * What a vendor's invoice says, filled into the bill being raised.
 *
 * ── WHY THE FORM WAS BLANK ───────────────────────────────────────────
 *
 * REPORTED: "this asking me to fill everything manually. it must gets
 * fulfilled after uploading the invoice."
 *
 * It was exactly that. The purchase dialog took the file, checked its
 * size and type, attached it — and read nothing. Every figure on a
 * vendor bill was typed off a PDF sitting open next to the form, which
 * is both the slowest way to do it and the one that produces a bill
 * reading `Sales_DL_1368_26-27.pdf` in the invoice-number field,
 * because the file name is the only thing to hand.
 *
 * ── WHAT THE ORDER ALREADY KNOWS IS NOT OVERWRITTEN ──────────────────
 *
 * The bill arrives knowing its purchase order, and from the order its
 * vendor — chosen by a person from the vendor master, with an id behind
 * it. A name read off a scan has no id and may be spelt differently on
 * the invoice than in the master ("Ltd" against "Limited"). Replacing a
 * chosen vendor with a read one would break the link to the master and
 * look like a correction nobody made.
 *
 * So the rule is: the reader fills what is EMPTY and never argues with
 * what the order already established. It is doing the typing, not the
 * deciding.
 *
 * ── AND IT NEVER SILENTLY DISAGREES ABOUT MONEY ──────────────────────
 *
 * A total that does not equal taxable + tax is the single most useful
 * thing the reader can notice, and the one thing it must not quietly
 * fix: it means a figure was misread, or the invoice carries a
 * round-off or a cess this form has no box for. Both want a person's
 * eye, so both are reported rather than adjusted.
 */

export interface PurchaseScanFields {
  invoiceNo: string;
  invoiceDate: string;
  vendorName: string;
  vendorGstin: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  currency: string;
  dueDate: string;
  poNumber: string;
  notes: string;
}

export interface ScanOutcome {
  /** The bill with everything the reader could fill in. */
  bill: PurchaseBill;
  /** What the person checking should be told, in the order it matters. */
  notes: string[];
}

/** Within a rupee: a scan reads round-off differently from a calculator. */
const AGREES = (a: number, b: number) => Math.abs(a - b) < 1;

export function billFromScan(
  bill: PurchaseBill,
  scanned: PurchaseScanFields | null,
  { fileName = "", error = "" }: { fileName?: string; error?: string } = {},
): ScanOutcome {
  if (!scanned) {
    return {
      bill,
      /* SAID FIRST AND SAID PLAINLY. If the reader failed, every figure
         on this form has to be typed, and somebody who thinks it was
         read will trust blanks they should be filling. */
      notes: [
        error
          ? `${fileName || "That file"} could not be read — ${error}. Everything below has to be filled in by hand.`
          : `${fileName || "That file"} could not be read. Everything below has to be filled in by hand.`,
      ],
    };
  }

  const notes: string[] = [];
  const next: PurchaseBill = { ...bill };

  /* The order's own vendor wins — see the note above. */
  if (!next.vendorName.trim() && scanned.vendorName) next.vendorName = scanned.vendorName;
  else if (
    scanned.vendorName
    && next.vendorName.trim()
    && !sameish(next.vendorName, scanned.vendorName)
  ) {
    notes.push(
      `The invoice is from "${scanned.vendorName}" but the order is against "${next.vendorName}". `
      + "Check it is the right file before filing it.",
    );
  }

  if (!next.vendorGstin.trim() && scanned.vendorGstin) next.vendorGstin = scanned.vendorGstin;

  /* THE FILE NAME IS NOT AN INVOICE NUMBER. Taken only when the reader
     actually found one printed on the page. */
  if (scanned.invoiceNo) next.invoiceNo = scanned.invoiceNo;
  if (scanned.invoiceDate) next.invoiceDate = scanned.invoiceDate;
  if (scanned.dueDate) next.dueDate = scanned.dueDate;
  if (scanned.currency) next.currency = scanned.currency;

  const anyTax = scanned.taxableValue || scanned.cgst || scanned.sgst || scanned.igst || scanned.total;
  if (anyTax) {
    next.taxableValue = scanned.taxableValue;
    next.cgst = scanned.cgst;
    next.sgst = scanned.sgst;
    next.igst = scanned.igst;
    next.total = scanned.total || scanned.taxableValue + scanned.cgst + scanned.sgst + scanned.igst;

    /* BOTH HEADS AT ONCE IS NOT A THING. An invoice charges CGST+SGST
       within a state or IGST across one, never both, so a scan showing
       all three has read a column wrong. */
    if ((scanned.cgst || scanned.sgst) && scanned.igst) {
      notes.push(
        "The invoice appears to charge CGST/SGST and IGST together, which no invoice does. "
        + "Check the tax boxes against the file.",
      );
    }

    const sum = next.taxableValue + next.cgst + next.sgst + next.igst;
    if (next.total && !AGREES(sum, next.total)) {
      notes.push(
        `Taxable plus tax comes to ${round(sum)}, but the invoice total reads ${round(next.total)}. `
        + "That is usually a round-off or a cess — check before filing.",
      );
    }
  } else {
    notes.push("No figures could be read off this invoice. Fill the amounts in by hand.");
  }

  /* The order is already known; a PO number read off the page is only
     worth mentioning when it names a DIFFERENT order. */
  if (
    scanned.poNumber
    && next.poNumber.trim()
    && !sameish(scanned.poNumber, next.poNumber)
  ) {
    notes.push(
      `The invoice quotes order "${scanned.poNumber}" but is being filed against "${next.poNumber}".`,
    );
  }

  if (scanned.notes) notes.push(scanned.notes);

  return { bill: next, notes };
}

/** Ignoring case, punctuation and the Ltd/Limited sort of difference. */
function sameish(a: string, b: string): boolean {
  const norm = (v: string) => v
    .toLowerCase()
    .replace(/\b(private|pvt|limited|ltd|llp|inc|corp|co)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return true;
  return x === y || x.includes(y) || y.includes(x);
}

const round = (n: number) => String(Math.round(n * 100) / 100);
