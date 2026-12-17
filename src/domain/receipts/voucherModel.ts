import { amountInWordsForCurrency } from "../words/amountInWords";
import { fmtDate } from "../dates";
import { placeOfSupplyLabel, voucherTax, type ReceiptVoucher } from "./voucher";

/**
 * What a receipt voucher SAYS, apart from how it is drawn.
 *
 * The same split the quotation PDF uses: this file owns the words, the
 * labels and the arithmetic; the renderer owns millimetres. Putting a
 * figure or a caption in the renderer instead is how the printed document
 * and anything else that shows it drift apart.
 *
 * ── THE PARTICULARS ARE PRESCRIBED, AND THEY ARE ALL HERE ────────────
 *
 * Rule 50 lists eleven, (a) to (k), and this builds every one:
 *
 *   (a) our name, address and GSTIN          → supplier
 *   (b) the serial                           → number
 *   (c) date of issue                        → date
 *   (d) their name, address and GSTIN —      → recipient
 *       the GSTIN only "if registered"
 *   (e) description of goods or services     → description
 *   (f) amount of advance taken              → money
 *   (g) rate of tax                          → money
 *   (h) amount of tax charged                → money
 *   (i) place of supply with State and code  → placeOfSupply
 *   (j) whether tax is payable on reverse
 *       charge                               → reverseCharge, never blank
 *   (k) signature                            → signature block
 *
 * NOTHING IS INVENTED. A GSTIN, an address or a rate that the workspace
 * has not configured is left out or said to be absent — never filled in
 * with something plausible. A tax document carrying a GSTIN nobody
 * entered is worse than one carrying none.
 */

export interface VoucherCompany {
  name?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
  gstin?: string;
  pan?: string;
  cin?: string;
  phone?: string;
  email?: string;
  website?: string;
}

export interface VoucherParty {
  name: string;
  addressLines: string[];
  /** "GSTIN 07AAGCT9158R1Z0", or "" when there is none to print. */
  gstin: string;
}

export interface VoucherModel {
  /** The document names itself. Not "Advance Receipt", not "Money Receipt". */
  title: string;
  number: string;
  date: string;
  supplier: VoucherParty;
  recipient: VoucherParty;
  /** Label/value pairs: what was received and how. */
  receipt: [string, string][];
  /** The tax computation, as rows that print in order. */
  money: [string, string][];
  /** "Rupees One Lakh Eighteen Thousand Only". */
  inWords: string;
  /** Said on the face of the document — see voucherTax. */
  legends: string[];
  /** Always printed, never blank: Rule 50(j). */
  reverseCharge: string;
  signature: { by: string; for: string };
}

const text = (v: unknown): string => String(v ?? "").trim();

/** An address as lines, dropping what was never filled in. */
function addressLines(p: {
  address?: string; city?: string; state?: string; pincode?: string; country?: string;
}): string[] {
  const street = text(p.address).split("\n").map((l) => l.trim()).filter(Boolean);
  const town = [text(p.city), text(p.state), text(p.pincode)].filter(Boolean).join(", ");
  const country = text(p.country);
  return [...street, town, country && country !== "India" ? country : ""].filter(Boolean);
}

export function voucherModel(opts: {
  voucher: ReceiptVoucher;
  company: VoucherCompany;
  /** Their billing address and GSTIN, as the customer record holds them. */
  customer?: {
    address?: string; city?: string; state?: string; pincode?: string;
    country?: string; gstin?: string;
  } | null;
  /** Who signs. Falls back to the company itself. */
  signatory?: { name?: string; designation?: string } | null;
  /** How money is written. */
  money: (amount: number) => string;
}): VoucherModel {
  const v = opts.voucher;
  const c = opts.customer ?? {};
  const t = voucherTax(v);

  const legends = [...t.notes];
  /* THE CONVENTION IS PRINTED, because the rules do not fix one: an
     advance can be inclusive of tax or on top of it depending on what was
     agreed, and a document that leaves it implicit is one their accounts
     team has to guess at. */
  legends.push(t.rate !== null
    ? (t.inclusive
      ? "The amount received is inclusive of tax."
      : "The amount received is exclusive of tax; the tax shown is payable in addition.")
    : "");

  const money: [string, string][] = [["Amount of advance taken", opts.money(t.taxable)]];
  if (t.rate !== null) {
    if (t.intra) {
      money.push([`CGST @ ${t.rate / 2}%`, opts.money(t.cgst)]);
      money.push([`SGST @ ${t.rate / 2}%`, opts.money(t.sgst)]);
    } else {
      money.push([`IGST @ ${t.rate}%`, opts.money(t.igst)]);
    }
  } else {
    /* NIL, NOT BLANK. The rate and the tax are prescribed particulars;
       leaving them off invites "did they forget?", and the legend above
       already says under what the nil arises. */
    money.push(["Rate of tax", "Nil"]);
    money.push(["Amount of tax charged", opts.money(0)]);
  }
  money.push(["Total", opts.money(t.total)]);

  return {
    title: "Receipt Voucher",
    number: v.number,
    /* AS A PERSON WRITES A DATE. "2026-12-17" is how it is stored and
       not how it is read, and this is a document that goes to somebody
       outside the company. */
    date: fmtDate(v.receivedOn),
    supplier: {
      name: text(opts.company.name),
      addressLines: addressLines(opts.company),
      gstin: text(opts.company.gstin),
    },
    recipient: {
      name: text(v.customerName),
      addressLines: addressLines(c),
      /* ONLY IF REGISTERED. Rule 50(d) asks for their GSTIN only when
         they have one; an unregistered customer's voucher simply does
         not carry the field, and nothing is made up to fill it. */
      gstin: text(c.gstin),
    },
    receipt: [
      ["Received on", fmtDate(v.receivedOn)],
      ["By", text(v.method) || "Not stated"],
      ...(text(v.reference) ? ([["Reference", text(v.reference)]] as [string, string][]) : []),
      ["Against", text(v.description)],
      ...(text(v.placeOfSupply)
        ? ([["Place of supply", placeOfSupplyLabel(v.placeOfSupply)]] as [string, string][])
        : []),
    ],
    money,
    inWords: amountInWordsForCurrency(t.total, v.currency),
    legends: legends.filter(Boolean),
    /* Rule 50(j), and it is a yes-or-no question: a blank is not an
       answer to it. */
    reverseCharge: v.reverseCharge ? "Yes" : "No",
    signature: {
      by: text(opts.signatory?.name),
      for: text(opts.company.name),
    },
  };
}
