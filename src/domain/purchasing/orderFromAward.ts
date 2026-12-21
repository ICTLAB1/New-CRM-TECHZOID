import { newPurchaseOrder, type DocSettings, type SalesDocument } from "../documents/create";
import type { Customer } from "../customers/customer";
import type { DraftOrder } from "./award";
import type { Requisition } from "./requisition";
import type { Vendor } from "./vendor";

/**
 * The awarded lines, as an actual purchase order.
 *
 * ── IT IS A DRAFT, AND THAT IS THE POINT ─────────────────────────────
 *
 * Nothing is issued to a supplier by this. It builds the document the
 * buyer would otherwise have typed from the quote — supplier, lines,
 * rates, terms, the requirement it answers — and leaves it in Draft for
 * them to read and send. The approval rule that governs a purchase
 * order is unchanged and applies to this one exactly as to any other;
 * raising it here is not a way round it.
 *
 * ── THE SUPPLIER'S DETAILS COME FROM THE SUPPLIER RECORD ─────────────
 *
 * Not from the quote. A quote is a price; the address and the GSTIN
 * that have to be right on a purchase order are the ones kept on the
 * supplier master, where somebody checked them. What the quote supplies
 * is what only the quote knows: the rates, the terms and how long the
 * prices hold.
 *
 * ── AND IT GOES WHERE THE GOODS GO ───────────────────────────────────
 *
 * A requirement raised for a customer drop-ships: `newPurchaseOrder`
 * fills the delivery block from the customer when one is handed in, and
 * the customer is handed in here for exactly that reason. The customer
 * is never shown to the supplier in the REQUEST — see
 * requisitionForVendor — but a supplier who is shipping to a site has to
 * be told the address, and by then they have won the order.
 */

export function purchaseOrderFromAward(
  draft: DraftOrder,
  ctx: {
    req: Requisition;
    settings: DocSettings;
    user: { id: string; name: string };
    /** The customer the goods are for, when the requirement named one. */
    customer?: Customer | null;
    vendor?: Vendor | null;
    today?: string;
  },
): SalesDocument {
  const base = newPurchaseOrder({
    settings: ctx.settings,
    user: ctx.user,
    customer: ctx.customer ?? null,
    ...(ctx.today ? { today: ctx.today } : {}),
  });

  const v = ctx.vendor ?? null;
  const address = [v?.address, v?.city, v?.pincode].map((s) => String(s ?? "").trim()).filter(Boolean).join(", ");
  const forQuotes = (v?.contacts ?? []).find((c) => c.forQuotes) ?? (v?.contacts ?? [])[0];

  return {
    ...base,
    currency: draft.currency || base.currency,

    vendorName: draft.vendorName || v?.name || "",
    vendorContact: forQuotes?.name ?? "",
    vendorAddress: address,
    vendorState: String(v?.state ?? ""),
    vendorCountry: String(v?.country ?? "") || base.vendorCountry,
    vendorGstin: String(v?.gstin ?? ""),
    vendorEmail: forQuotes?.email ?? "",
    vendorPhone: forQuotes?.phone ?? "",

    /* What this order answers, on the face of it. A supplier who gets
       three orders in a week needs to know which conversation this one
       came out of, and so does anybody here reading it a month later. */
    referenceNo: String(ctx.req.number ?? "") || base.referenceNo,
    paymentTerms: draft.paymentTerms || base.paymentTerms,
    deliveryTerms: draft.leadDays
      ? `${draft.leadDays} working days from the date of this order`
      : base.deliveryTerms,

    items: draft.lines.map((l, i) => ({
      id: `${base.id}-${i + 1}`,
      desc: l.desc,
      subDesc: l.subDesc,
      brand: l.brand,
      sku: l.sku,
      hsn: l.hsn,
      qty: l.qty,
      unit: l.unit,
      rate: l.rate,
      /* NO DISCOUNT. The rate IS the quoted price; a discount column on
         a purchase order would be this company telling the supplier
         what to charge. */
      disc: 0,
      gst: l.gst,
    })),

    notes: [base.notes, draft.notes].map((s) => String(s ?? "").trim()).filter(Boolean).join("\n"),
  };
}
