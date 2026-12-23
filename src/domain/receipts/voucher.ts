import { STATES } from "../geo/states";

/**
 * The receipt voucher: what a customer gets when they pay in advance.
 *
 * ── WHY THIS IS A DOCUMENT AND NOT AN EMAIL ──────────────────────────
 *
 * The CRM already acknowledges a payment, and that email says of itself —
 * correctly — that it is "not a tax invoice or a receipt voucher under
 * GST". A receipt voucher is the document a registered person must issue
 * when an advance is received, with particulars the rules prescribe. A
 * cheerful note a customer's accounts team files as one is a problem for
 * them at assessment; that is exactly why the acknowledgement disclaims
 * it, and why this exists instead of being bolted onto it.
 *
 * ── WHAT THIS MODULE DECIDES, AND WHAT IT REFUSES TO ─────────────────
 *
 * It arranges the particulars and does the arithmetic. It does NOT decide
 * the company's tax position: the rate comes from the catalogue or from
 * the person raising it, the supply type is asked rather than guessed,
 * and where something is not determinable the voucher says so on its face
 * instead of this file inventing an answer. Nothing here fabricates a
 * GSTIN, a rate, or a place of supply.
 *
 * ── GOODS AND SERVICES ARE NOT THE SAME ──────────────────────────────
 *
 * An advance against SERVICES attracts tax at the time it is received. An
 * advance against GOODS does not, for a registered supplier — the
 * liability arises on the invoice instead. Both still want a voucher: the
 * document records the money and its particulars either way, and the one
 * for goods simply carries no tax.
 *
 * Because that distinction changes what the customer owes, it is ASKED,
 * never inferred from the description. `supply: "unknown"` is a real
 * answer and is printed as one.
 */

export type SupplyKind = "goods" | "services" | "unknown";

export type VoucherState = "issued" | "adjusted" | "refunded" | "cancelled";

import type { ReceiptAgainst } from "./against";

export interface ReceiptVoucher {
  id: string;
  ownerId: string;
  companyId: string | null;
  customerId: string | null;
  customerName: string;
  /** The serial. See `serialProblem` for what one may look like. */
  number: string;
  receivedOn: string;
  /** The money that arrived, as it arrived. */
  amount: number;
  currency: string;
  state: VoucherState;
  /** How much has since been set against invoices. */
  adjusted: number;
  /** How much of it has gone back, and under which refund voucher. */
  refunded?: number;
  refundNumber?: string;
  refundedOn?: string;

  /** NEFT, cheque, UPI, cash. */
  method: string;
  /** The UTR, cheque number — what the customer will quote back. */
  reference: string;
  /** What the advance is against. Rule 50 wants a description. */
  description: string;
  /**
   * The proforma or invoice this money was taken against.
   *
   * ASKED FOR: "it should be against some PI or quotation settled with
   * the payment updated". Absent on a receipt nobody linked — plenty of
   * money arrives before anything is raised for it, and refusing to
   * record that would be worse than recording it unlinked.
   *
   * THE NUMBER AND DATE ARE KEPT BESIDE THE ID, not looked up: a
   * receipt is a document in its own right and has to stay readable
   * whatever becomes of the proforma it names. The same rule the refund
   * voucher follows for rule 51(e).
   */
  against?: ReceiptAgainst | null;

  supply: SupplyKind;
  /** The GST rate as a percentage, or null when it is not determinable. */
  taxRate: number | null;
  /** The customer's state, for the place of supply. */
  placeOfSupply: string;
  /** Our own state, which decides CGST+SGST against IGST. */
  sellerState: string;
  reverseCharge: boolean;
  /**
   * Whether the money that arrived already includes the tax.
   *
   * THE RULES DO NOT SAY. Rule 50 asks for the amount of advance taken,
   * the rate, and the amount of tax, and nowhere states whether the first
   * is gross or net of the third. It is a contract question, not a
   * statutory one: "one lakh plus GST" and "one lakh inclusive" are
   * different deals and the same rule covers both.
   *
   * So it is a field, it defaults to inclusive — which is the ordinary
   * reading of a bare advance, and the conservative one, since it never
   * asks the customer for more than they sent — and it is PRINTED on the
   * voucher. A document that leaves this implicit is one the customer's
   * accounts team has to guess at.
   */
  amountIsInclusive: boolean;
  notes: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * THE DEFAULT RATE WHEN NOTHING IS DETERMINABLE.
 *
 * Where the rate of tax is not determinable at the time an advance is
 * received, tax is to be paid at eighteen per cent. It is a fallback the
 * rules name, not a guess this file makes, and it is applied only when
 * somebody has said the rate is unknown — never silently in place of an
 * answer nobody was asked for.
 */
export const RATE_WHEN_UNKNOWN = 18;

/**
 * Why a voucher for a goods advance carries no tax.
 *
 * PRINTED, AND IT CITES ITS AUTHORITY. The rate and tax fields are
 * prescribed particulars with nothing real to carry here, and a document
 * showing them blank invites the question "did they forget?". Showing nil
 * and saying under what the nil arises answers it on the page.
 */
export const GOODS_LEGEND =
  "No GST is payable on an advance for a supply of goods — "
  + "Notification No. 66/2017-Central Tax dated 15.11.2017. "
  + "Tax arises on the invoice.";

export function blankVoucher(ownerId: string, companyId: string | null): ReceiptVoucher {
  const now = Date.now();
  return {
    id: `rv-${now}-${Math.random().toString(36).slice(2, 8)}`,
    ownerId,
    companyId,
    customerId: null,
    customerName: "",
    number: "",
    receivedOn: new Date().toISOString().slice(0, 10),
    amount: 0,
    currency: "INR",
    state: "issued",
    adjusted: 0,
    method: "",
    reference: "",
    description: "",
    supply: "unknown",
    taxRate: null,
    placeOfSupply: "",
    sellerState: "",
    reverseCharge: false,
    amountIsInclusive: true,
    notes: "",
    createdAt: now,
    updatedAt: now,
  };
}

const round = (n: number): number => Math.round(n * 100) / 100;

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/* ── the serial ──────────────────────────────────────────────────────── */

/** Letters, numerals, hyphen and slash, and no more than sixteen of them. */
const SERIAL_OK = /^[A-Za-z0-9/-]{1,16}$/;

/**
 * What is wrong with this serial, or "" when nothing is.
 *
 * SIXTEEN CHARACTERS IS A HARD CAP and the usual way a CRM breaks it is a
 * series that looks tidy on screen: "TZ/RV/2026-27/0001" is eighteen. The
 * rule is checked here rather than trusted to whoever configures the
 * prefix, because the first time anybody notices otherwise is when a
 * return is being filed.
 */
export function serialProblem(number: string): string {
  const s = String(number ?? "").trim();
  if (!s) return "A receipt voucher needs a serial number.";
  if (s.length > 16) {
    return `That serial is ${s.length} characters. A receipt voucher's serial may be at most 16.`;
  }
  if (!SERIAL_OK.test(s)) {
    return "A serial may contain letters, numerals, hyphen and slash — nothing else.";
  }
  return "";
}

/* ── the money ───────────────────────────────────────────────────────── */

export interface VoucherTax {
  /** What the advance is worth before tax. */
  taxable: number;
  /** The rate actually applied, or null when no tax is charged. */
  rate: number | null;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  /** taxable + tax. The same as the money received when inclusive. */
  total: number;
  /** Whether the money that arrived was treated as including the tax. */
  inclusive: boolean;
  /** Same state as ours, so the tax splits into CGST and SGST. */
  intra: boolean;
  /** Said on the face of the voucher when something was not determinable. */
  notes: string[];
}

/**
 * The tax on an advance.
 *
 * INCLUSIVE OR EXCLUSIVE IS THE CONTRACT'S ANSWER, NOT OURS. See
 * `amountIsInclusive`. Inclusive is the default and the tax is backed out
 * of the money that arrived; exclusive adds the tax on top, which means
 * the total on the voucher is more than the customer has sent, and the
 * voucher says so.
 *
 * NO TAX ON AN ADVANCE FOR GOODS, for a registered supplier outside the
 * composition levy: the liability arises on the invoice instead. The
 * voucher still has to exist — the obligation to issue one is triggered
 * by receiving the money, not by tax being due — so it records the money,
 * charges nothing, and says on its face why, rather than leaving a reader
 * to wonder whether somebody forgot.
 *
 * NOT DETERMINABLE IS AN ANSWER. Where the rate is not determinable, tax
 * is charged at the rate the rules name for that case. Where the NATURE
 * of the supply is not determinable — which is what an unknown state
 * amounts to, since inter-State or intra-State cannot be decided without
 * both — it is treated as an inter-State supply.
 */
export function voucherTax(v: Pick<ReceiptVoucher,
  "amount" | "supply" | "taxRate" | "placeOfSupply" | "sellerState">
  & { amountIsInclusive?: boolean }): VoucherTax {
  const paid = round(num(v.amount));
  const notes: string[] = [];

  if (v.supply === "goods") {
    notes.push(GOODS_LEGEND);
    return {
      taxable: paid, rate: null, cgst: 0, sgst: 0, igst: 0, tax: 0,
      total: paid, intra: false, inclusive: true, notes,
    };
  }

  let rate = v.taxRate;
  if (rate === null || !Number.isFinite(Number(rate))) {
    rate = RATE_WHEN_UNKNOWN;
    notes.push(
      `The rate of tax was not determinable when this advance was received, so tax has been charged at ${RATE_WHEN_UNKNOWN}%.`,
    );
  }
  rate = Number(rate);

  /* THE NATURE OF THE SUPPLY DECIDES THE SPLIT, and where it is not
     determinable it is treated as inter-State. Our own state being blank
     is the same case: we cannot say it is intra-State without knowing
     both halves. */
  const theirs = String(v.placeOfSupply ?? "").trim();
  const ours = String(v.sellerState ?? "").trim();
  const determinable = !!theirs && !!ours;
  if (!determinable) {
    notes.push(
      "The nature of the supply was not determinable when this advance was received, so it has been treated as an inter-State supply.",
    );
  }
  const intra = determinable && theirs.toLowerCase() === ours.toLowerCase();

  const inclusive = v.amountIsInclusive !== false;
  /* Inclusive: backed out of what arrived. Exclusive: added on top, and
     then the total is MORE than the money received — which is a real
     state of affairs on a "plus GST" contract and is printed as one. */
  const taxable = inclusive ? (rate > 0 ? round((paid * 100) / (100 + rate)) : paid) : paid;
  const tax = inclusive ? round(paid - taxable) : round((taxable * rate) / 100);

  /* HALVED ON THE TAXABLE VALUE, NOT ON THE TAX, so a rate that does not
     halve evenly cannot leave CGST + SGST disagreeing with the total by a
     paisa. The remainder goes to SGST. */
  const cgst = intra ? round(tax / 2) : 0;
  const sgst = intra ? round(tax - cgst) : 0;

  return {
    taxable,
    rate,
    cgst,
    sgst,
    igst: intra ? 0 : tax,
    tax,
    total: round(taxable + tax),
    intra,
    inclusive,
    notes,
  };
}

/** "Delhi (07)" — the state with its code, as a place of supply is written. */
export function placeOfSupplyLabel(state: string): string {
  const name = String(state ?? "").trim();
  if (!name) return "";
  const code = STATES.find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1];
  return code ? `${name} (${code})` : name;
}

/* ── what is left of it ──────────────────────────────────────────────── */

/** The part of an advance not yet set against any invoice. */
export function unadjusted(
  v: Pick<ReceiptVoucher, "amount" | "adjusted" | "state"> & { refunded?: number },
): number {
  if (v.state === "cancelled" || v.state === "refunded") return 0;
  /* Money that went back is not money we are holding, even while the
     receipt is still live because only part of it was returned. */
  return Math.max(0, round(num(v.amount) - num(v.adjusted) - num(v.refunded)));
}

/**
 * What stops this voucher being issued, or "" when nothing does.
 *
 * CHECKED BEFORE IT IS RAISED, not after it has gone to the customer. A
 * tax document reissued with a correction is a conversation with their
 * accounts department that nobody wanted.
 */
export function voucherProblem(v: ReceiptVoucher): string {
  const serial = serialProblem(v.number);
  if (serial) return serial;
  if (!(num(v.amount) > 0)) return "A receipt voucher needs the amount that was received.";
  if (!String(v.receivedOn ?? "").trim()) return "A receipt voucher needs the date the money arrived.";
  if (!String(v.customerName ?? "").trim()) return "A receipt voucher needs the customer it was received from.";
  if (!String(v.description ?? "").trim()) {
    return "Say what the advance is against — a receipt voucher has to describe the supply.";
  }
  return "";
}

/* ── the series ──────────────────────────────────────────────────────── */

/**
 * The Indian financial year a date falls in, as a series writes it.
 *
 * APRIL TO MARCH, and the serial has to be unique within one — so a
 * voucher dated 31 March and one dated 1 April belong to different
 * series, and a counter that reset on 1 January would make last year's
 * numbers collide with this year's.
 */
export function financialYear(iso: string): string {
  const d = String(iso ?? "").slice(0, 10);
  /* A date that is not one gives no year at all. Number("") is 0, which
     is finite, so the shape is checked rather than the parse. */
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return "";
  const year = Number(d.slice(0, 4));
  const month = Number(d.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/** "RV/26-27/" — the prefix a voucher's serial is built on. */
export function seriesPrefix(base: string, iso: string): string {
  const fy = financialYear(iso);
  const stem = String(base ?? "RV").trim().replace(/\/+$/, "") || "RV";
  return fy ? `${stem}/${fy}/` : `${stem}/`;
}

/**
 * The next serial in a series, given the ones already spent.
 *
 * SUGGESTED, NEVER ALLOCATED HERE. The database's unique index is what
 * actually decides; this only saves somebody typing, and reads the
 * highest number already used rather than counting rows — a cancelled
 * voucher keeps its serial, and counting would hand it out again.
 *
 * IT REFUSES TO OVERFLOW THE CAP. If the next number would take the
 * serial past sixteen characters, "" comes back and whoever is raising it
 * is asked for one, rather than a document going out with a serial the
 * rules do not allow.
 */
export function nextSerial(prefix: string, spent: readonly string[], width = 4): string {
  let highest = 0;
  for (const s of spent) {
    const text = String(s ?? "").trim();
    if (!text.toUpperCase().startsWith(prefix.toUpperCase())) continue;
    const tail = text.slice(prefix.length);
    if (!/^\d+$/.test(tail)) continue;
    highest = Math.max(highest, Number(tail));
  }
  const next = String(highest + 1).padStart(width, "0");
  const serial = prefix + next;
  return serialProblem(serial) ? "" : serial;
}
